// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

contract QuoteDesk {
    using SafeERC20 for IERC20;

    error InvalidConfiguration();
    error UnknownScenario();
    error DemoUsdAlreadyClaimed();

    uint256 public constant AMOUNT_OUT = 1 ether;
    uint256 public constant SALE_PROCEEDS = 2_050e6;
    uint256 public constant FAUCET_AMOUNT = 5_000e6;
    uint64 public constant HEDGE_WINDOW = 10 seconds;

    IERC20 public immutable demoEth;
    IERC20 public immutable demoUsd;
    address public immutable maker;

    mapping(address buyer => bool claimed) public hasClaimedDemoUsd;
    uint256 public fillCount;

    event QuoteFilled(
        bytes32 indexed fillId,
        address indexed buyer,
        uint8 indexed scenario,
        uint256 amountOut,
        uint256 saleProceeds,
        uint256 maxSpend,
        uint64 deadline
    );

    constructor(address demoEth_, address demoUsd_, address maker_) {
        if (demoEth_ == address(0) || demoUsd_ == address(0) || maker_ == address(0) || demoEth_ == demoUsd_) {
            revert InvalidConfiguration();
        }
        demoEth = IERC20(demoEth_);
        demoUsd = IERC20(demoUsd_);
        maker = maker_;
    }

    function claimDemoUsd() external {
        if (hasClaimedDemoUsd[msg.sender]) revert DemoUsdAlreadyClaimed();
        hasClaimedDemoUsd[msg.sender] = true;
        demoUsd.safeTransfer(msg.sender, FAUCET_AMOUNT);
    }

    function fillQuote(uint8 scenario) external returns (bytes32 fillId) {
        if (scenario > 1) revert UnknownScenario();
        uint256 maxSpend = scenario == 0 ? 2_030e6 : 1_950e6;
        uint64 deadline = uint64(block.timestamp) + HEDGE_WINDOW;
        fillId = keccak256(abi.encode(block.chainid, address(this), ++fillCount));

        demoUsd.safeTransferFrom(msg.sender, maker, SALE_PROCEEDS);
        demoEth.safeTransfer(msg.sender, AMOUNT_OUT);

        emit QuoteFilled(fillId, msg.sender, scenario, AMOUNT_OUT, SALE_PROCEEDS, maxSpend, deadline);
    }
}
