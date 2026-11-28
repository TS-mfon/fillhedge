// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {AbstractReactive} from "reactive-lib-omni/base/AbstractReactive.sol";
import {ISystemContract} from "reactive-lib-omni/interfaces/ISystemContract.sol";
import {HedgeVault} from "./HedgeVault.sol";
import {QuoteDesk} from "./QuoteDesk.sol";

contract HedgeReactor is AbstractReactive {
    error InvalidConfiguration();
    error UnauthorizedOwner();
    error CallbackAlreadySet();
    error CallbackNotSet();

    uint64 public constant CALLBACK_GAS_LIMIT = 500_000;

    uint256 public immutable quoteFilledTopic = uint256(QuoteDesk.QuoteFilled.selector);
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

        SYSTEM.subscribe(originChainId_, desk_, quoteFilledTopic, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
    }

    function setCallback(address recipient) external {
        if (msg.sender != owner) revert UnauthorizedOwner();
        if (callback != address(0)) revert CallbackAlreadySet();
        if (recipient == address(0)) revert InvalidConfiguration();
        callback = recipient;
    }

    function react(LogRecord calldata log) external override onlySystem {
        if (log.chainId != originChainId || log.contractAddress != desk || log.topic0 != quoteFilledTopic) return;

        bytes32 fillId = bytes32(log.topic1);
        if (requestedHedges[fillId]) return;
        address recipient = callback;
        if (recipient == address(0)) revert CallbackNotSet();

        (uint256 amountOut,, uint256 maxSpend, uint64 deadline) =
            abi.decode(log.data, (uint256, uint256, uint256, uint64));
        bytes32 originTxHash = bytes32(log.txHash);
        requestedHedges[fillId] = true;

        // The destination proxy replaces the first argument with this reactor's address.
        bytes memory payload =
            abi.encodeCall(HedgeVault.executeHedge, (address(0), fillId, originTxHash, amountOut, maxSpend, deadline));
        SYSTEM.requestCallbackV_1_0(
            ISystemContract.CallbackConfiguration_V_1_0({
                chainId: destinationChainId, recipient: recipient, gasLimit: CALLBACK_GAS_LIMIT, payload: payload
            })
        );

        emit HedgeRequested(fillId, originTxHash, amountOut, maxSpend, deadline);
    }
}
