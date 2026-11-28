// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {AbstractPayer} from "reactive-lib-omni/base/AbstractPayer.sol";
import {IReactive} from "reactive-lib-omni/interfaces/IReactive.sol";
import {ISystemContract} from "reactive-lib-omni/interfaces/ISystemContract.sol";
import {HedgeReactor} from "../src/HedgeReactor.sol";
import {TestSupport, Vm} from "./TestSupport.sol";

contract MockOmniSystem {
    bytes32 public subscription;
    uint256 public requestCount;
    ISystemContract.CallbackConfiguration_V_1_0 private requestedCallback;

    function subscribe(uint256 chainId, address source, uint256 topic0, uint256 topic1, uint256 topic2, uint256 topic3)
        external
    {
        subscription = keccak256(abi.encode(msg.sender, chainId, source, topic0, topic1, topic2, topic3));
    }

    function requestCallbackV_1_0(ISystemContract.CallbackConfiguration_V_1_0 calldata config) external {
        requestedCallback = config;
        ++requestCount;
    }

    function lastRequest() external view returns (ISystemContract.CallbackConfiguration_V_1_0 memory) {
        return requestedCallback;
    }
}

contract HedgeReactorTest is TestSupport {
    address private constant SYSTEM = 0x8888888888888888888888888888888888888888;
    address private constant DESK = address(0xDE5C);
    address private constant VAULT = address(0x7A017);
    address private constant OWNER = address(0xA11CE);
    uint256 private constant SOURCE_CHAIN_ID = 84532;
    uint256 private constant DESTINATION_CHAIN_ID = 1301;
    uint256 private constant IGNORE = 0xa65f96fc951c35ead38878e0f0b7a3c744a6f5ccc1476b313353ce31712313ad;
    uint256 private constant QUOTE_FILLED =
        uint256(keccak256("QuoteFilled(bytes32,address,uint8,uint256,uint256,uint256,uint64)"));
    bytes32 private constant HEDGE_REQUESTED = keccak256("HedgeRequested(bytes32,bytes32,uint256,uint256,uint64)");
    bytes32 private constant FILL_ID = keccak256("origin fill");
    bytes32 private constant ORIGIN_TX_HASH = keccak256("origin transaction");
    uint64 private constant DEADLINE = 1_800_000_010;

    HedgeReactor private reactor;
    MockOmniSystem private system;

    function setUp() public {
        MockOmniSystem mock = new MockOmniSystem();
        vm.etch(SYSTEM, address(mock).code);
        system = MockOmniSystem(SYSTEM);
        reactor = new HedgeReactor(SOURCE_CHAIN_ID, DESK, DESTINATION_CHAIN_ID, OWNER);
    }

    function testSubscribesToTheQuoteDeskOnTheOriginChain() public view {
        bytes32 subscription =
            keccak256(abi.encode(address(reactor), SOURCE_CHAIN_ID, DESK, QUOTE_FILLED, IGNORE, IGNORE, IGNORE));
        require(system.subscription() == subscription, "scoped subscription");
    }

    function testRequestsNativeOmniCallbackWithOriginFillData() public {
        setCallback();

        vm.recordLogs();
        dispatch(quoteLog(SOURCE_CHAIN_ID, DESK, QUOTE_FILLED));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        require(logs.length == 1, "single hedge request event");
        Vm.Log memory entry = logs[0];
        require(
            entry.emitter == address(reactor) && entry.topics[0] == HEDGE_REQUESTED, "reactor emitted hedge request"
        );
        require(entry.topics[1] == FILL_ID && entry.topics[2] == ORIGIN_TX_HASH, "origin identifiers");
        (uint256 amountOut, uint256 maxSpend, uint64 deadline) = abi.decode(entry.data, (uint256, uint256, uint64));
        require(amountOut == 1 ether && maxSpend == 1_950e6 && deadline == DEADLINE, "origin limits unchanged");

        ISystemContract.CallbackConfiguration_V_1_0 memory config = system.lastRequest();
        require(config.chainId == DESTINATION_CHAIN_ID && config.recipient == VAULT, "callback destination");
        require(config.gasLimit == 500_000, "callback gas limit");
        bytes memory expectedPayload = abi.encodeWithSignature(
            "executeHedge(address,bytes32,bytes32,uint256,uint256,uint64)",
            address(0),
            FILL_ID,
            ORIGIN_TX_HASH,
            1 ether,
            1_950e6,
            DEADLINE
        );
        require(keccak256(config.payload) == keccak256(expectedPayload), "native callback payload");
        require(system.requestCount() == 1, "one native request");

        dispatch(quoteLog(SOURCE_CHAIN_ID, DESK, QUOTE_FILLED));
        require(system.requestCount() == 1, "duplicate fills cannot request another callback");
    }

    function testOnlySystemCanDeliverRelayLog() public {
        setCallback();
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, address(this), SYSTEM));
        reactor.react(quoteLog(SOURCE_CHAIN_ID, DESK, QUOTE_FILLED));
    }

    function testIgnoresLogsOutsideTheSubscription() public {
        setCallback();
        dispatch(quoteLog(1, DESK, QUOTE_FILLED));
        dispatch(quoteLog(SOURCE_CHAIN_ID, address(0x999), QUOTE_FILLED));
        dispatch(quoteLog(SOURCE_CHAIN_ID, DESK, 0));
        require(system.requestCount() == 0, "out-of-scope logs cannot request callbacks");
    }

    function testOnlyOwnerCanSetTheCallbackOnce() public {
        vm.expectRevert(HedgeReactor.UnauthorizedOwner.selector);
        reactor.setCallback(VAULT);

        vm.expectRevert(HedgeReactor.InvalidConfiguration.selector);
        vm.prank(OWNER);
        reactor.setCallback(address(0));

        setCallback();

        vm.expectRevert(HedgeReactor.CallbackAlreadySet.selector);
        vm.prank(OWNER);
        reactor.setCallback(address(0x456));

        require(reactor.callback() == VAULT, "original callback persists");
    }

    function testRelayCanRetryAfterCallbackConfiguration() public {
        IReactive.LogRecord memory log = quoteLog(SOURCE_CHAIN_ID, DESK, QUOTE_FILLED);
        vm.expectRevert(HedgeReactor.CallbackNotSet.selector);
        dispatch(log);

        setCallback();
        dispatch(log);
        require(system.requestCount() == 1, "configuration permits callback request");
    }

    function setCallback() private {
        vm.prank(OWNER);
        reactor.setCallback(VAULT);
    }

    function dispatch(IReactive.LogRecord memory log) private {
        vm.prank(SYSTEM);
        reactor.react(log);
    }

    function quoteLog(uint256 chainId, address source, uint256 topic0)
        private
        pure
        returns (IReactive.LogRecord memory)
    {
        return IReactive.LogRecord({
            chainId: chainId,
            contractAddress: source,
            topic0: topic0,
            topic1: uint256(FILL_ID),
            topic2: uint256(uint160(address(0xB0B))),
            topic3: 1,
            data: abi.encode(uint256(1 ether), uint256(2_050e6), uint256(1_950e6), DEADLINE),
            blockNumber: 45,
            opCode: 0,
            blockHash: 99,
            txHash: uint256(ORIGIN_TX_HASH),
            logIndex: 4
        });
    }
}
