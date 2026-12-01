// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {AbstractPayer} from "reactive-lib-omni/base/AbstractPayer.sol";
import {IPayable} from "reactive-lib-omni/interfaces/IPayable.sol";

contract WalletRefillVault is AbstractPayer {
    using SafeERC20 for IERC20;

    error InvalidConfiguration();
    error UnauthorizedOwner();
    error UnauthorizedReactor();
    error ReactorAlreadySet();
    error ReactorNotSet();
    error InvalidAmount();
    error InsufficientReserve();
    error FaucetAlreadyClaimed();
    error FaucetEmpty();

    uint256 public constant FAUCET_AMOUNT = 250e6;

    enum Outcome {
        None,
        Refilled,
        BalanceSufficient,
        InsufficientReserve,
        RuleChanged
    }

    struct Rule {
        uint256 minimum;
        uint256 target;
        uint256 version;
        uint256 updatedAtBlock;
        bool enabled;
    }

    struct Payment {
        address wallet;
        bytes32 originTxHash;
        uint256 logIndex;
        uint256 blockNumber;
        uint256 version;
    }

    IERC20 public immutable token;
    address public immutable owner;
    address public reactor;
    uint256 public faucetBalance;
    mapping(address wallet => Rule) public rules;
    mapping(address wallet => uint256 amount) public reserves;
    mapping(address wallet => bool claimed) public faucetClaimed;
    mapping(bytes32 transferId => bool seen) public processed;

    event RuleConfigured(address indexed wallet, uint256 version, bool enabled);
    event ReserveDeposited(address indexed wallet, uint256 amount);
    event ReserveWithdrawn(address indexed wallet, uint256 amount);
    event RefillResult(
        bytes32 indexed originTxHash,
        uint256 indexed originLogIndex,
        address indexed wallet,
        Outcome outcome,
        uint256 balanceBefore,
        uint256 balanceAfter,
        uint256 reserveAfter,
        uint256 amount,
        uint256 version
    );

    constructor(address proxy_, IERC20 token_, address owner_) payable AbstractPayer(IPayable(payable(proxy_))) {
        if (proxy_ == address(0) || address(token_) == address(0) || owner_ == address(0)) {
            revert InvalidConfiguration();
        }
        token = token_;
        owner = owner_;
    }

    function setReactor(address reactor_) external {
        if (msg.sender != owner) revert UnauthorizedOwner();
        if (reactor != address(0)) revert ReactorAlreadySet();
        if (reactor_ == address(0)) revert InvalidConfiguration();
        reactor = reactor_;
    }

    function configure(uint256 minimum, uint256 target, bool enabled) external {
        if (reactor == address(0)) revert ReactorNotSet();
        if (minimum == 0 || target < minimum) revert InvalidConfiguration();

        uint256 version = rules[msg.sender].version + 1;
        rules[msg.sender] = Rule(minimum, target, version, block.number, enabled);
        emit RuleConfigured(msg.sender, version, enabled);
    }

    function deposit(uint256 amount) external {
        if (amount == 0) revert InvalidAmount();
        token.safeTransferFrom(msg.sender, address(this), amount);
        reserves[msg.sender] += amount;
        emit ReserveDeposited(msg.sender, amount);
    }

    function withdraw(uint256 amount) external {
        if (amount == 0) revert InvalidAmount();
        if (amount > reserves[msg.sender]) revert InsufficientReserve();
        reserves[msg.sender] -= amount;
        token.safeTransfer(msg.sender, amount);
        emit ReserveWithdrawn(msg.sender, amount);
    }

    function fundFaucet(uint256 amount) external {
        if (amount == 0) revert InvalidAmount();
        token.safeTransferFrom(msg.sender, address(this), amount);
        faucetBalance += amount;
    }

    function claimDemoUsd() external {
        if (faucetClaimed[msg.sender]) revert FaucetAlreadyClaimed();
        if (faucetBalance < FAUCET_AMOUNT) revert FaucetEmpty();
        faucetClaimed[msg.sender] = true;
        faucetBalance -= FAUCET_AMOUNT;
        token.safeTransfer(msg.sender, FAUCET_AMOUNT);
    }

    function executeRefill(
        address requester,
        address wallet,
        bytes32 originTxHash,
        uint256 originLogIndex,
        uint256 originBlock,
        uint256 version
    ) external onlyServiceProvider {
        if (requester == address(0) || requester != reactor) revert UnauthorizedReactor();
        completeRefill(Payment(wallet, originTxHash, originLogIndex, originBlock, version));
    }

    function completeRefill(Payment memory payment) private {
        bytes32 transferId = keccak256(abi.encode(payment.originTxHash, payment.logIndex));
        if (processed[transferId]) return;
        processed[transferId] = true;

        address wallet = payment.wallet;
        uint256 balance = token.balanceOf(wallet);
        (Outcome outcome, uint256 amount) = refill(wallet, balance, payment.blockNumber, payment.version);
        emit RefillResult(
            payment.originTxHash,
            payment.logIndex,
            wallet,
            outcome,
            balance,
            balance + amount,
            reserves[wallet],
            amount,
            payment.version
        );
    }

    function refill(address wallet, uint256 balance, uint256 originBlock, uint256 version)
        private
        returns (Outcome outcome, uint256 amount)
    {
        Rule memory rule = rules[wallet];
        if (!rule.enabled || rule.version != version || originBlock <= rule.updatedAtBlock) {
            return (Outcome.RuleChanged, 0);
        }
        if (balance >= rule.minimum) return (Outcome.BalanceSufficient, 0);

        amount = rule.target - balance;
        if (reserves[wallet] < amount) return (Outcome.InsufficientReserve, 0);
        reserves[wallet] -= amount;
        token.safeTransfer(wallet, amount);
        return (Outcome.Refilled, amount);
    }
}
