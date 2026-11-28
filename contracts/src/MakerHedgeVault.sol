// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {AbstractCallback} from "reactive-lib-omni/base/AbstractCallback.sol";
import {IPayable} from "reactive-lib-omni/interfaces/IPayable.sol";
import {IV3SwapRouter} from "./HedgeVault.sol";

contract MakerHedgeVault is AbstractCallback, ReentrancyGuard {
    using SafeERC20 for IERC20;

    error InvalidConfiguration();
    error InvalidAmount();
    error InsufficientReserve();
    error DemoReserveAlreadyClaimed();
    error DemoFaucetEmpty();

    enum Outcome {
        Unset,
        Executed,
        Expired,
        InsufficientReserve,
        SwapRejected
    }

    uint24 public constant POOL_FEE = 3_000;
    uint256 public constant DEMO_RESERVE = 5_000e6;
    uint256 private constant GAS_FOR_SETTLEMENT = 65_000;

    IV3SwapRouter public immutable router;
    IERC20 public immutable demoEth;
    IERC20 public immutable demoUsd;

    mapping(address maker => uint256 balance) public reserves;
    mapping(address maker => bool claimed) public claimedDemoReserve;
    mapping(bytes32 fillId => Outcome outcome) public outcomes;
    uint256 public faucetBalance;

    event ReserveChanged(address indexed maker, uint256 balance);
    event HedgeResult(
        bytes32 indexed fillId, bytes32 indexed originTxHash, uint8 outcome, uint256 amountBought, uint256 amountSpent
    );

    constructor(address callbackProxy_, address reactive_, address router_, address demoEth_, address demoUsd_)
        payable
        AbstractCallback(IPayable(payable(callbackProxy_)), reactive_)
    {
        if (
            callbackProxy_ == address(0) || reactive_ == address(0) || router_ == address(0) || demoEth_ == address(0)
                || demoUsd_ == address(0) || demoEth_ == demoUsd_
        ) revert InvalidConfiguration();

        router = IV3SwapRouter(router_);
        demoEth = IERC20(demoEth_);
        demoUsd = IERC20(demoUsd_);
    }

    function fundDemoFaucet(uint256 amount) external nonReentrant {
        if (amount == 0) revert InvalidAmount();
        demoUsd.safeTransferFrom(msg.sender, address(this), amount);
        faucetBalance += amount;
    }

    function claimDemoReserve() external nonReentrant {
        if (claimedDemoReserve[msg.sender]) revert DemoReserveAlreadyClaimed();
        if (faucetBalance < DEMO_RESERVE) revert DemoFaucetEmpty();
        claimedDemoReserve[msg.sender] = true;
        faucetBalance -= DEMO_RESERVE;
        _setReserve(msg.sender, reserves[msg.sender] + DEMO_RESERVE);
    }

    function deposit(uint256 amount) external nonReentrant {
        if (amount == 0) revert InvalidAmount();
        demoUsd.safeTransferFrom(msg.sender, address(this), amount);
        _setReserve(msg.sender, reserves[msg.sender] + amount);
    }

    function withdraw(uint256 amount) external nonReentrant {
        if (amount == 0) revert InvalidAmount();
        uint256 balance = reserves[msg.sender];
        if (balance < amount) revert InsufficientReserve();
        _setReserve(msg.sender, balance - amount);
        demoUsd.safeTransfer(msg.sender, amount);
    }

    function executeHedge(
        address callbackSender,
        address maker,
        bytes32 fillId,
        bytes32 originTxHash,
        uint256 amountOut,
        uint256 maxSpend,
        uint64 deadline
    ) external onlyServiceProvider onlyCallbackSender(callbackSender) nonReentrant {
        if (outcomes[fillId] != Outcome.Unset) return;

        (Outcome outcome, uint256 spent) = _buyBack(maker, amountOut, maxSpend, deadline);
        outcomes[fillId] = outcome;
        emit HedgeResult(fillId, originTxHash, uint8(outcome), outcome == Outcome.Executed ? amountOut : 0, spent);
    }

    function _buyBack(address maker, uint256 amountOut, uint256 maxSpend, uint64 deadline)
        private
        returns (Outcome outcome, uint256 spent)
    {
        if (block.timestamp > deadline) return (Outcome.Expired, 0);
        if (maxSpend == 0) return (Outcome.SwapRejected, 0);
        uint256 balance = reserves[maker];
        if (balance < maxSpend) return (Outcome.InsufficientReserve, 0);

        demoUsd.forceApprove(address(router), maxSpend);
        uint256 remaining = gasleft();
        // Keep enough gas to clear the approval and emit the result even if the swap fails.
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
            _setReserve(maker, balance - amountIn);
            outcome = Outcome.Executed;
            spent = amountIn;
        } catch {
            outcome = Outcome.SwapRejected;
        }
        demoUsd.forceApprove(address(router), 0);
    }

    function _setReserve(address maker, uint256 balance) private {
        reserves[maker] = balance;
        emit ReserveChanged(maker, balance);
    }
}
