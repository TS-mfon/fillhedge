// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AbstractPayer} from "reactive-lib-omni/base/AbstractPayer.sol";
import {IReactive} from "reactive-lib-omni/interfaces/IReactive.sol";
import {ISystemContract} from "reactive-lib-omni/interfaces/ISystemContract.sol";
import {DemoToken} from "../src/DemoToken.sol";
import {WalletRefillReactor} from "../src/WalletRefillReactor.sol";
import {WalletRefillVault} from "../src/WalletRefillVault.sol";
import {MockMakerCallbackProxy} from "./MakerHedgeReactor.t.sol";
import {TestSupport, Vm} from "./TestSupport.sol";

interface RefillCheatcodes {
    function getBlockNumber() external view returns (uint256);
    function roll(uint256 newHeight) external;
}

contract MockRefillSystem {
    mapping(bytes32 key => bool active) public subscriptions;
    ISystemContract.CallbackConfiguration_V_1_0[] private requests;

    function subscribe(uint256 chainId, address source, uint256 topic0, uint256 topic1, uint256 topic2, uint256 topic3)
        external
    {
        subscriptions[keccak256(abi.encode(msg.sender, chainId, source, topic0, topic1, topic2, topic3))] = true;
    }

    function unsubscribe(
        uint256 chainId,
        address source,
        uint256 topic0,
        uint256 topic1,
        uint256 topic2,
        uint256 topic3
    ) external {
        delete subscriptions[keccak256(abi.encode(msg.sender, chainId, source, topic0, topic1, topic2, topic3))];
    }

    function requestCallbackV_1_0(ISystemContract.CallbackConfiguration_V_1_0 calldata config) external {
        requests.push(config);
    }

    function request(uint256 index) external view returns (ISystemContract.CallbackConfiguration_V_1_0 memory) {
        return requests[index];
    }

    function requestCount() external view returns (uint256) {
        return requests.length;
    }
}

contract WalletRefillTest is TestSupport {
    address private constant SYSTEM = 0x8888888888888888888888888888888888888888;
    address private constant WALLET = address(0xA11CE);
    address private constant OTHER_WALLET = address(0xB0B);
    address private constant MERCHANT = address(0xCA5E);
    uint256 private constant BASE = 84_532;
    uint256 private constant IGNORE = 0xa65f96fc951c35ead38878e0f0b7a3c744a6f5ccc1476b313353ce31712313ad;
    bytes32 private constant RESULT_TOPIC =
        keccak256("RefillResult(bytes32,uint256,address,uint8,uint256,uint256,uint256,uint256,uint256)");
    RefillCheatcodes private constant cheat = RefillCheatcodes(address(vm));

    struct Result {
        uint8 outcome;
        uint256 balanceBefore;
        uint256 balanceAfter;
        uint256 reserveAfter;
        uint256 amount;
        uint256 version;
    }

    DemoToken private token;
    MockRefillSystem private system;
    MockMakerCallbackProxy private proxy;
    WalletRefillVault private vault;
    WalletRefillReactor private reactor;

    function setUp() public {
        vm.chainId(BASE);
        vm.etch(SYSTEM, address(new MockRefillSystem()).code);
        system = MockRefillSystem(SYSTEM);
        proxy = new MockMakerCallbackProxy();
        token = new DemoToken("DemoUSD", "DemoUSD", 6, address(this));
        vault = new WalletRefillVault(address(proxy), IERC20(address(token)), address(this));
        reactor = new WalletRefillReactor(BASE, address(token), address(vault));
        vault.setReactor(address(reactor));
    }

    function testNormalPaymentRestoresWalletAndRecordsBothBalances() public {
        seedWallet(WALLET, 200e6);
        IReactive.LogRecord memory registration = configure(WALLET, 25e6, 100e6, true);
        bytes32 expected = subscription(address(vault), registration.topic0, IGNORE);
        require(system.subscriptions(expected), "scoped subscription to vault rules");
        dispatch(registration);
        require(system.subscriptions(transferSubscription(WALLET)), "subscribes to the registered sender");
        require(!system.subscriptions(transferSubscription(OTHER_WALLET)), "other senders remain unsubscribed");
        rollNextBlock();

        IReactive.LogRecord memory payment = transfer(WALLET, MERCHANT, 80e6, 5);
        require(token.balanceOf(WALLET) == 20e6 && token.balanceOf(MERCHANT) == 80e6, "ordinary transfer settled");
        dispatch(payment);
        require(system.requestCount() == 1, "the payment requests one callback");
        deliver(0, payment, Result(1, 20e6, 100e6, 120e6, 80e6, 1));
        require(token.balanceOf(WALLET) == 100e6, "wallet restored to the configured target");
        require(vault.reserves(WALLET) == 120e6, "only the shortfall was charged");
    }

    function testBalanceAtTheMinimumKeepsTheReserveIntact() public {
        seedWallet(WALLET, 200e6);
        armWallet();

        IReactive.LogRecord memory payment = transfer(WALLET, MERCHANT, 75e6, 0);
        dispatch(payment);
        deliver(0, payment, Result(2, 25e6, 25e6, 200e6, 0, 1));
        require(token.balanceOf(WALLET) == 25e6 && vault.reserves(WALLET) == 200e6, "minimum is a strict boundary");
    }

    function testCannotPartiallyRefillOrUseAnotherWalletsReserve() public {
        seedWallet(WALLET, 79e6);
        seedWallet(OTHER_WALLET, 200e6);
        armWallet();

        IReactive.LogRecord memory payment = transfer(WALLET, MERCHANT, 80e6, 0);
        dispatch(payment);
        deliver(0, payment, Result(3, 20e6, 20e6, 79e6, 0, 1));
        require(token.balanceOf(WALLET) == 20e6 && vault.reserves(WALLET) == 79e6, "reserve stays intact on refusal");
        require(vault.reserves(OTHER_WALLET) == 200e6, "other wallet reserve stays isolated");
        vm.expectRevert(WalletRefillVault.InsufficientReserve.selector);
        vm.prank(WALLET);
        vault.withdraw(80e6);
    }

    function testTwoPaymentsInOneTransactionRecheckCurrentBalanceAndDeduplicateDelivery() public {
        seedWallet(WALLET, 200e6);
        armWallet();

        IReactive.LogRecord memory firstPayment = transfer(WALLET, MERCHANT, 70e6, 3);
        IReactive.LogRecord memory secondPayment = transfer(WALLET, MERCHANT, 10e6, 4);
        dispatch(firstPayment);
        dispatch(secondPayment);
        dispatch(secondPayment);
        require(system.requestCount() == 2, "each log index in the transaction gets at most one request");

        deliver(0, firstPayment, Result(1, 20e6, 100e6, 120e6, 80e6, 1));
        deliver(1, secondPayment, Result(2, 100e6, 100e6, 120e6, 0, 1));
        ISystemContract.CallbackConfiguration_V_1_0 memory request = system.request(0);
        vm.recordLogs();
        proxy.deliver(request.recipient, address(reactor), request.payload);
        require(vm.getRecordedLogs().length == 0, "redelivery emits no second result");
        require(token.balanceOf(WALLET) == 100e6 && vault.reserves(WALLET) == 120e6, "only one refill is needed");
    }

    function testEditPreservesFundsDuringOldCallbackBeforeReactiveSeesTheEdit() public {
        seedWallet(WALLET, 200e6);
        armWallet();
        IReactive.LogRecord memory payment = transfer(WALLET, MERCHANT, 80e6, 0);
        dispatch(payment);

        rollNextBlock();
        IReactive.LogRecord memory edited = configure(WALLET, 25e6, 150e6, true);
        deliver(0, payment, Result(4, 20e6, 20e6, 200e6, 0, 1));
        dispatch(edited);
        rollNextBlock();
        IReactive.LogRecord memory laterPayment = transfer(WALLET, MERCHANT, 1e6, 0);
        dispatch(laterPayment);
        deliver(1, laterPayment, Result(1, 19e6, 150e6, 69e6, 131e6, 2));
    }

    function testPausedRuleRejectsPendingCallbackAndOlderRegistrationCannotRearmIt() public {
        seedWallet(WALLET, 200e6);
        IReactive.LogRecord memory original = configure(WALLET, 25e6, 100e6, true);
        dispatch(original);
        rollNextBlock();
        IReactive.LogRecord memory payment = transfer(WALLET, MERCHANT, 80e6, 0);
        dispatch(payment);

        rollNextBlock();
        IReactive.LogRecord memory paused = configure(WALLET, 25e6, 100e6, false);
        deliver(0, payment, Result(4, 20e6, 20e6, 200e6, 0, 1));
        dispatch(paused);
        dispatch(original);
        (uint256 version,, bool enabled) = reactor.registrations(WALLET);
        require(version == 2 && !enabled, "delayed first rule does not replace the newer disabled rule");
        require(!system.subscriptions(transferSubscription(WALLET)), "disabling drops the exact sender subscription");

        vm.prank(WALLET);
        vault.withdraw(200e6);
        require(token.balanceOf(WALLET) == 220e6 && vault.reserves(WALLET) == 0, "owner can withdraw after pausing");
    }

    function testTransferBeforeActivationDoesNotUseNewRule() public {
        seedWallet(WALLET, 200e6);
        IReactive.LogRecord memory earlierPayment = transfer(WALLET, MERCHANT, 80e6, 0);
        rollNextBlock();
        armWallet();
        dispatch(earlierPayment);
        require(system.requestCount() == 0, "delayed payment cannot activate a later rule");
    }

    function testIgnoresSelfTransfersReserveFundingZeroAmountAndUnregisteredSenders() public {
        seedWallet(WALLET, 0);
        seedWallet(OTHER_WALLET, 0);
        armWallet();
        dispatch(transfer(WALLET, MERCHANT, 0, 0));
        dispatch(transfer(WALLET, WALLET, 1e6, 1));
        dispatch(transfer(OTHER_WALLET, MERCHANT, 90e6, 2));

        vm.prank(WALLET);
        token.approve(address(vault), 80e6);
        vm.recordLogs();
        vm.prank(WALLET);
        vault.deposit(80e6);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        require(logs[0].emitter == address(token), "reserve funding transfers DemoUSD");
        dispatch(originLog(logs[0], keccak256("reserve funding transaction"), 3));
        require(token.balanceOf(WALLET) == 20e6 && vault.reserves(WALLET) == 80e6, "funding reduces the wallet balance");
        require(system.requestCount() == 0, "wallet funding is not counted as spending");
    }

    function testCallbackRequiresBothTheProxyAndTheConfiguredReactor() public {
        seedWallet(WALLET, 200e6);
        armWallet();
        IReactive.LogRecord memory payment = transfer(WALLET, MERCHANT, 80e6, 0);

        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, address(this), SYSTEM));
        reactor.react(payment);
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, address(this), address(proxy)));
        vault.executeRefill(address(reactor), WALLET, bytes32(payment.txHash), 0, payment.blockNumber, 1);
        vm.expectRevert(WalletRefillVault.UnauthorizedReactor.selector);
        vm.prank(address(proxy));
        vault.executeRefill(OTHER_WALLET, WALLET, bytes32(payment.txHash), 0, payment.blockNumber, 1);
        require(
            token.balanceOf(WALLET) == 20e6 && vault.reserves(WALLET) == 200e6, "failed calls leave funds untouched"
        );
    }

    function testReactorFiltersOtherSourcesBeforeRequestingRefills() public {
        seedWallet(WALLET, 200e6);
        armWallet();

        DemoToken unrelatedToken = new DemoToken("Other wallet asset", "OTHER", 6, address(this));
        unrelatedToken.mint(WALLET, 80e6);
        vm.recordLogs();
        vm.prank(WALLET);
        unrelatedToken.transfer(MERCHANT, 80e6);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        dispatch(originLog(logs[0], keccak256("unrelated asset payment"), 0));

        vm.chainId(1);
        dispatch(transfer(WALLET, MERCHANT, 80e6, 0));
        require(system.requestCount() == 0, "watch is restricted to DemoUSD on Base Sepolia");
    }

    function testRuleRequiresAValidMinimumAndTarget() public {
        vm.expectRevert(WalletRefillVault.InvalidConfiguration.selector);
        vm.prank(WALLET);
        vault.configure(0, 100e6, true);
        vm.expectRevert(WalletRefillVault.InvalidConfiguration.selector);
        vm.prank(WALLET);
        vault.configure(25e6, 24e6, true);
        (,, uint256 version,, bool enabled) = vault.rules(WALLET);
        require(version == 0 && !enabled, "invalid settings do not create a rule");
    }

    function testRuleCanBeSavedOnlyAfterOwnerBindsTheReactor() public {
        WalletRefillVault unwired = new WalletRefillVault(address(proxy), IERC20(address(token)), address(this));
        vm.expectRevert(WalletRefillVault.ReactorNotSet.selector);
        vm.prank(WALLET);
        unwired.configure(25e6, 100e6, true);
        vm.expectRevert(WalletRefillVault.UnauthorizedOwner.selector);
        vm.prank(WALLET);
        unwired.setReactor(address(reactor));
        unwired.setReactor(address(reactor));
        vm.expectRevert(WalletRefillVault.ReactorAlreadySet.selector);
        unwired.setReactor(OTHER_WALLET);
        require(unwired.reactor() == address(reactor), "deployment owner sets a permanent callback source");
    }

    function testFaucetIsPreFundedAndSeparateFromUserReserves() public {
        seedWallet(OTHER_WALLET, 200e6);
        token.mint(address(this), 250e6);
        token.approve(address(vault), 250e6);
        vault.fundFaucet(250e6);

        vm.prank(WALLET);
        vault.claimDemoUsd();
        require(token.balanceOf(WALLET) == 250e6 && vault.reserves(WALLET) == 0, "one fixed grant to the wallet");
        vm.expectRevert(WalletRefillVault.FaucetAlreadyClaimed.selector);
        vm.prank(WALLET);
        vault.claimDemoUsd();
        vm.expectRevert(WalletRefillVault.FaucetEmpty.selector);
        vm.prank(OTHER_WALLET);
        vault.claimDemoUsd();
        require(
            vault.reserves(OTHER_WALLET) == 200e6 && token.balanceOf(OTHER_WALLET) == 100e6,
            "faucet cannot pay with reserves"
        );
    }

    function armWallet() private {
        dispatch(configure(WALLET, 25e6, 100e6, true));
        rollNextBlock();
    }

    function seedWallet(address wallet, uint256 reserve) private {
        token.mint(wallet, 100e6 + reserve);
        if (reserve > 0) {
            vm.prank(wallet);
            token.approve(address(vault), reserve);
            vm.prank(wallet);
            vault.deposit(reserve);
        }
    }

    function configure(address wallet, uint256 minimum, uint256 target, bool enabled)
        private
        returns (IReactive.LogRecord memory)
    {
        vm.recordLogs();
        vm.prank(wallet);
        vault.configure(minimum, target, enabled);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        require(logs.length == 1 && logs[0].emitter == address(vault), "rule configuration log");
        return originLog(logs[0], keccak256("rule transaction"), 0);
    }

    function transfer(address wallet, address recipient, uint256 amount, uint256 logIndex)
        private
        returns (IReactive.LogRecord memory)
    {
        vm.recordLogs();
        vm.prank(wallet);
        token.transfer(recipient, amount);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        require(logs.length == 1 && logs[0].emitter == address(token), "payment transfer log");
        bytes32 transactionHash = keccak256(abi.encode("origin transaction", cheat.getBlockNumber()));
        return originLog(logs[0], transactionHash, logIndex);
    }

    function originLog(Vm.Log memory entry, bytes32 transactionHash, uint256 logIndex)
        private
        view
        returns (IReactive.LogRecord memory)
    {
        uint256 sourceBlock = cheat.getBlockNumber();
        return IReactive.LogRecord({
            chainId: block.chainid,
            contractAddress: entry.emitter,
            topic0: uint256(entry.topics[0]),
            topic1: uint256(entry.topics[1]),
            topic2: entry.topics.length > 2 ? uint256(entry.topics[2]) : 0,
            topic3: entry.topics.length > 3 ? uint256(entry.topics[3]) : 0,
            data: entry.data,
            blockNumber: sourceBlock,
            opCode: 2,
            blockHash: uint256(keccak256(abi.encode(sourceBlock))),
            txHash: uint256(transactionHash),
            logIndex: logIndex
        });
    }

    function dispatch(IReactive.LogRecord memory log) private {
        vm.prank(SYSTEM);
        reactor.react(log);
    }

    function deliver(uint256 index, IReactive.LogRecord memory payment, Result memory expected) private {
        ISystemContract.CallbackConfiguration_V_1_0 memory request = system.request(index);
        require(request.chainId == BASE && request.recipient == address(vault), "Base vault is the callback target");
        vm.recordLogs();
        proxy.deliver(request.recipient, address(reactor), request.payload);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        Vm.Log memory result = logs[logs.length - 1];
        require(
            result.emitter == address(vault) && result.topics[0] == RESULT_TOPIC, "vault recorded resulting balances"
        );
        require(
            result.topics[1] == bytes32(payment.txHash) && result.topics[2] == bytes32(payment.logIndex),
            "origin identity"
        );
        require(result.topics[3] == bytes32(payment.topic1), "origin wallet");
        require(keccak256(result.data) == keccak256(abi.encode(expected)), "amounts and outcome in receipt");
    }

    function rollNextBlock() private {
        cheat.roll(cheat.getBlockNumber() + 1);
    }

    function transferSubscription(address wallet) private view returns (bytes32) {
        return subscription(address(token), uint256(IERC20.Transfer.selector), uint256(uint160(wallet)));
    }

    function subscription(address emitter, uint256 topic, uint256 indexedSender) private view returns (bytes32) {
        return keccak256(abi.encode(address(reactor), BASE, emitter, topic, indexedSender, IGNORE, IGNORE));
    }
}
