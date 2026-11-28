// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {AbstractPayer} from "reactive-lib-omni/base/AbstractPayer.sol";
import {IReactive} from "reactive-lib-omni/interfaces/IReactive.sol";
import {ISystemContract} from "reactive-lib-omni/interfaces/ISystemContract.sol";
import {DemoToken} from "../src/DemoToken.sol";
import {MakerHedgeReactor} from "../src/MakerHedgeReactor.sol";
import {MakerQuoteDesk} from "../src/MakerQuoteDesk.sol";
import {MakerHedgeVault} from "../src/MakerHedgeVault.sol";
import {MockOmniSystem} from "./HedgeReactor.t.sol";
import {MockSwapRouter02} from "./HedgeVault.t.sol";
import {TestSupport, Vm} from "./TestSupport.sol";

contract MockMakerCallbackProxy {
    function deliver(address target, address reactor, bytes calldata payload) external {
        (bool success,) = target.call(bytes.concat(payload[:4], abi.encode(reactor), payload[36:]));
        require(success, "callback delivery");
    }
}

contract MakerHedgeReactorTest is TestSupport {
    address private constant SYSTEM = 0x8888888888888888888888888888888888888888;
    address private constant MAKER = address(0xA11CE);
    address private constant BUYER = address(0xB0B);
    uint256 private constant BASE = 84532;
    uint256 private constant UNICHAIN = 1301;
    uint256 private constant IGNORE = 0xa65f96fc951c35ead38878e0f0b7a3c744a6f5ccc1476b313353ce31712313ad;
    uint64 private constant NOW = 1_800_000_000;

    DemoToken private originEth;
    DemoToken private hedgeEth;
    MakerQuoteDesk private desk;
    MakerHedgeReactor private reactor;
    MakerHedgeVault private vault;
    MockOmniSystem private system;
    MockMakerCallbackProxy private proxy;

    function setUp() public {
        vm.etch(SYSTEM, address(new MockOmniSystem()).code);
        system = MockOmniSystem(SYSTEM);
        originEth = new DemoToken("DemoETH", "DemoETH", 18, address(this));
        DemoToken originUsd = new DemoToken("DemoUSD", "DemoUSD", 6, address(this));
        desk = new MakerQuoteDesk(address(originEth), address(originUsd));
        originEth.mint(MAKER, 3 ether);
        originUsd.mint(BUYER, 8_000e6);
        vm.prank(MAKER);
        originEth.approve(address(desk), 3 ether);
        vm.prank(BUYER);
        originUsd.approve(address(desk), 8_000e6);
        reactor = new MakerHedgeReactor(BASE, address(desk), UNICHAIN, address(this));
        proxy = new MockMakerCallbackProxy();

        hedgeEth = new DemoToken("DemoETH", "DemoETH", 18, address(this));
        DemoToken hedgeUsd = new DemoToken("DemoUSD", "DemoUSD", 6, address(this));
        MockSwapRouter02 router = new MockSwapRouter02(1_003e6);
        vault = new MakerHedgeVault(
            address(proxy), address(reactor), address(router), address(hedgeEth), address(hedgeUsd)
        );
        hedgeEth.mint(address(router), 3 ether);
        hedgeUsd.mint(address(this), 5_000e6);
        hedgeUsd.approve(address(vault), 5_000e6);
        vault.fundDemoFaucet(5_000e6);
        vm.prank(MAKER);
        vault.claimDemoReserve();
        vm.chainId(BASE);
        vm.warp(NOW);
    }

    function testOnlyEligibleSalesMatchTheNativeSubscription() public view {
        uint256 topic = uint256(MakerQuoteDesk.MakerQuoteFilled.selector);
        bytes32 expected = keccak256(abi.encode(address(reactor), BASE, address(desk), topic, IGNORE, IGNORE, 1));
        require(system.subscription() == expected, "Omni indexes the triggering decision");
    }

    function testEditedRuleCarriesTheSameSaleThroughTheCallback() public {
        reactor.setCallback(address(vault));

        IReactive.LogRecord memory belowMinimum = sell(1 ether, true);
        dispatch(belowMinimum);
        require(system.requestCount() == 0 && belowMinimum.topic3 == 2, "minimum filtered at origin and relay");

        IReactive.LogRecord memory eligible = sell(0.5 ether, true);
        dispatch(eligible);
        dispatch(eligible);
        require(system.requestCount() == 1 && eligible.topic3 == 1, "qualifying sale dispatched once");

        ISystemContract.CallbackConfiguration_V_1_0 memory request = system.lastRequest();
        require(request.chainId == UNICHAIN && request.recipient == address(vault), "maker vault destination");
        require(request.gasLimit == 500_000, "callback gas limit");
        proxy.deliver(request.recipient, address(reactor), request.payload);

        require(uint8(vault.outcomes(bytes32(eligible.topic1))) == 1, "same quote settled");
        require(
            hedgeEth.balanceOf(MAKER) == 0.5 ether && originEth.balanceOf(BUYER) == 1 ether, "tokens on both chains"
        );
        require(vault.reserves(MAKER) == 3_997e6, "debited the maker for the executed swap");
    }

    function testDisabledAndUnrelatedLogsCannotRequestAHedge() public {
        reactor.setCallback(address(vault));
        dispatch(sell(0.5 ether, false));
        IReactive.LogRecord memory log = sell(0.5 ether, true);
        log.chainId = UNICHAIN;
        dispatch(log);
        log.chainId = BASE;
        log.contractAddress = address(this);
        dispatch(log);
        log.contractAddress = address(desk);
        log.topic0 = 0;
        dispatch(log);
        require(system.requestCount() == 0, "no wrong origin callbacks");
    }

    function testOnlySystemRelaysAndOnlyOwnerSetsTheCallbackOnce() public {
        vm.expectRevert(MakerHedgeReactor.UnauthorizedOwner.selector);
        vm.prank(BUYER);
        reactor.setCallback(address(vault));

        IReactive.LogRecord memory sale = sell(0.5 ether, true);
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, address(this), SYSTEM));
        reactor.react(sale);
        vm.expectRevert(MakerHedgeReactor.CallbackNotSet.selector);
        dispatch(sale);

        reactor.setCallback(address(vault));
        vm.expectRevert(MakerHedgeReactor.CallbackAlreadySet.selector);
        reactor.setCallback(address(this));
        dispatch(sale);
        require(system.requestCount() == 1, "earlier failure did not mark the fill handled");
    }

    function sell(uint128 minimum, bool enabled) private returns (IReactive.LogRecord memory) {
        vm.prank(MAKER);
        uint64 revision = desk.saveQuote(1 ether, 2_050e6, minimum, 2_030e6, 10, enabled);
        vm.recordLogs();
        vm.prank(BUYER);
        bytes32 fillId = desk.fillQuote(MAKER, revision, 0.5 ether);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        Vm.Log memory sale = logs[logs.length - 1];
        return IReactive.LogRecord({
            chainId: BASE,
            contractAddress: sale.emitter,
            topic0: uint256(sale.topics[0]),
            topic1: uint256(fillId),
            topic2: uint256(sale.topics[2]),
            topic3: uint256(sale.topics[3]),
            data: sale.data,
            blockNumber: 42,
            opCode: 0,
            blockHash: 21,
            txHash: uint256(keccak256(abi.encode(fillId))),
            logIndex: 4
        });
    }

    function dispatch(IReactive.LogRecord memory log) private {
        vm.prank(SYSTEM);
        reactor.react(log);
    }
}
