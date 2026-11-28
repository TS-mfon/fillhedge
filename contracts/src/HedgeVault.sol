// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {AbstractCallback} from "reactive-lib-omni/base/AbstractCallback.sol";
import {IPayable} from "reactive-lib-omni/interfaces/IPayable.sol";

interface IV3SwapRouter {
    struct ExactOutputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 amountOut;
        uint256 amountInMaximum;
        uint160 sqrtPriceLimitX96;
    }

    function exactOutputSingle(ExactOutputSingleParams calldata params) external payable returns (uint256 amountIn);
}

contract HedgeVault is AbstractCallback, ReentrancyGuard {
    using SafeERC20 for IERC20;

    enum Outcome {
        Unset,
        Executed,
        Expired,
        InsufficientReserve,
        SwapRejected
    }

    error InvalidConfiguration();

    uint24 public constant POOL_FEE = 3000;
    uint256 private constant GAS_FOR_SETTLEMENT = 60_000;

    IV3SwapRouter public immutable router;
    IERC20 public immutable demoEth;
    IERC20 public immutable demoUsd;
    address public immutable maker;

    mapping(bytes32 fillId => Outcome outcome) public outcomes;

    event HedgeResult(
        bytes32 indexed fillId, bytes32 indexed originTxHash, uint8 outcome, uint256 amountBought, uint256 amountSpent
    );

    constructor(
        address callbackProxy_,
        address reactive_,
        address router_,
        address demoEth_,
        address demoUsd_,
        address maker_
    ) payable AbstractCallback(IPayable(payable(callbackProxy_)), reactive_) {
        if (
            callbackProxy_ == address(0) || reactive_ == address(0) || router_ == address(0) || demoEth_ == address(0)
                || demoUsd_ == address(0) || maker_ == address(0) || demoEth_ == demoUsd_
        ) revert InvalidConfiguration();

        router = IV3SwapRouter(router_);
        demoEth = IERC20(demoEth_);
        demoUsd = IERC20(demoUsd_);
        maker = maker_;
    }

    function callbackProxy() external view returns (address) {
        return address(_SERVICE_PROVIDER);
    }

    function reactive() external view returns (address) {
        return _CALLBACK_SENDER;
    }

    function executeHedge(
        address callbackSender,
        bytes32 fillId,
        bytes32 originTxHash,
        uint256 amountOut,
        uint256 maxSpend,
        uint64 deadline
    ) external onlyServiceProvider onlyCallbackSender(callbackSender) nonReentrant {
        if (outcomes[fillId] != Outcome.Unset) return;

        (Outcome outcome, uint256 amountSpent) = _execute(amountOut, maxSpend, deadline);
        outcomes[fillId] = outcome;
        emit HedgeResult(fillId, originTxHash, uint8(outcome), outcome == Outcome.Executed ? amountOut : 0, amountSpent);
    }

    function _execute(uint256 amountOut, uint256 maxSpend, uint64 deadline)
        private
        returns (Outcome outcome, uint256 amountSpent)
    {
        // SwapRouter02's exact-output parameters do not carry a deadline.
        if (block.timestamp > deadline) return (Outcome.Expired, 0);
        if (demoUsd.balanceOf(address(this)) < maxSpend) return (Outcome.InsufficientReserve, 0);

        demoUsd.forceApprove(address(router), maxSpend);
        uint256 remaining = gasleft();
        // Retain enough gas to clear the approval and record a failed swap.
        uint256 swapGas = remaining > GAS_FOR_SETTLEMENT ? remaining - GAS_FOR_SETTLEMENT : 0;
        try router.exactOutputSingle{gas: swapGas}(
            IV3SwapRouter.ExactOutputSingleParams({
                tokenIn: address(demoUsd),
                tokenOut: address(demoEth),
                fee: POOL_FEE,
                recipient: maker,
                amountOut: amountOut,
                amountInMaximum: maxSpend,
                sqrtPriceLimitX96: 0
            })
        ) returns (
            uint256 amountIn
        ) {
            outcome = Outcome.Executed;
            amountSpent = amountIn;
        } catch {
            outcome = Outcome.SwapRejected;
        }
        demoUsd.forceApprove(address(router), 0);
    }
}
