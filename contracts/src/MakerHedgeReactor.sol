// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {AbstractReactive} from "reactive-lib-omni/base/AbstractReactive.sol";
import {ISystemContract} from "reactive-lib-omni/interfaces/ISystemContract.sol";
import {MakerHedgeVault} from "./MakerHedgeVault.sol";
import {MakerQuoteDesk} from "./MakerQuoteDesk.sol";

contract MakerHedgeReactor is AbstractReactive {
    error InvalidConfiguration();
    error UnauthorizedOwner();
    error CallbackAlreadySet();
    error CallbackNotSet();

    uint64 public constant CALLBACK_GAS_LIMIT = 500_000;
    uint256 private constant ELIGIBLE = uint8(MakerQuoteDesk.Decision.Eligible);
    uint256 public immutable quoteFilledTopic = uint256(MakerQuoteDesk.MakerQuoteFilled.selector);

    uint256 public immutable originChainId;
    address public immutable desk;
    uint256 public immutable destinationChainId;
    address public immutable owner;

    address public callback;
    mapping(bytes32 fillId => bool requested) public requestedHedges;

    event HedgeRequested(
        bytes32 indexed fillId, bytes32 indexed originTxHash, uint256 amountOut, uint256 maxSpend, uint64 deadline
    );

    constructor(uint256 originChainId_, address desk_, uint256 destinationChainId_, address owner_) payable {
        if (originChainId_ == 0 || desk_ == address(0) || destinationChainId_ == 0 || owner_ == address(0)) {
            revert InvalidConfiguration();
        }
        originChainId = originChainId_;
        desk = desk_;
        destinationChainId = destinationChainId_;
        owner = owner_;

        SYSTEM.subscribe(originChainId_, desk_, quoteFilledTopic, REACTIVE_IGNORE, REACTIVE_IGNORE, ELIGIBLE);
    }

    function setCallback(address recipient) external {
        if (msg.sender != owner) revert UnauthorizedOwner();
        if (callback != address(0)) revert CallbackAlreadySet();
        if (recipient == address(0)) revert InvalidConfiguration();
        callback = recipient;
    }

    function react(LogRecord calldata log) external override onlySystem {
        if (
            log.chainId != originChainId || log.contractAddress != desk || log.topic0 != quoteFilledTopic
                || log.topic3 != ELIGIBLE
        ) return;

        bytes32 fillId = bytes32(log.topic1);
        if (requestedHedges[fillId]) return;
        address recipient = callback;
        if (recipient == address(0)) revert CallbackNotSet();

        (, uint256 amountOut,, uint256 maxSpend, uint64 deadline,,) =
            abi.decode(log.data, (address, uint256, uint256, uint256, uint64, uint64, uint128));
        address maker = address(uint160(log.topic2));
        bytes32 originTxHash = bytes32(log.txHash);
        requestedHedges[fillId] = true;

        // The callback proxy injects the reactor address into the leading argument.
        bytes memory payload = abi.encodeCall(
            MakerHedgeVault.executeHedge, (address(0), maker, fillId, originTxHash, amountOut, maxSpend, deadline)
        );
        SYSTEM.requestCallbackV_1_0(
            ISystemContract.CallbackConfiguration_V_1_0({
                chainId: destinationChainId, recipient: recipient, gasLimit: CALLBACK_GAS_LIMIT, payload: payload
            })
        );

        emit HedgeRequested(fillId, originTxHash, amountOut, maxSpend, deadline);
    }
}
