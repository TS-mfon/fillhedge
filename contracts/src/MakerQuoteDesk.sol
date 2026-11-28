// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

contract MakerQuoteDesk is ReentrancyGuard {
    using SafeERC20 for IERC20;

    error InvalidConfiguration();
    error InvalidQuote();
    error QuoteChanged();
    error InvalidFillSize();
    error DemoEthAlreadyClaimed();

    enum Decision {
        Disabled,
        Eligible,
        BelowMinimum
    }

    struct Quote {
        uint128 inventory;
        uint128 askPrice;
        uint128 minimumFill;
        uint128 maxBuybackPrice;
        uint64 windowSeconds;
        uint64 revision;
        bool hedgeEnabled;
    }

    uint256 public constant DEMO_ETH_CLAIM = 2 ether;
    uint64 public constant MAX_WINDOW = 1 hours;

    IERC20 public immutable demoEth;
    IERC20 public immutable demoUsd;

    mapping(address maker => Quote quote) public quotes;
    mapping(address maker => bool claimed) public claimedDemoEth;
    uint256 public fillCount;

    event QuoteUpdated(address indexed maker, uint64 indexed revision, uint128 inventory);
    event MakerQuoteFilled(
        bytes32 indexed fillId,
        address indexed maker,
        uint8 indexed decision,
        address buyer,
        uint256 amountOut,
        uint256 saleProceeds,
        uint256 maxSpend,
        uint64 deadline,
        uint64 revision,
        uint128 minimumFill
    );

    constructor(address demoEth_, address demoUsd_) {
        if (demoEth_ == address(0) || demoUsd_ == address(0) || demoEth_ == demoUsd_) revert InvalidConfiguration();
        demoEth = IERC20(demoEth_);
        demoUsd = IERC20(demoUsd_);
    }

    function saveQuote(
        uint128 inventory,
        uint128 askPrice,
        uint128 minimumFill,
        uint128 maxBuybackPrice,
        uint64 windowSeconds,
        bool hedgeEnabled
    ) external returns (uint64 revision) {
        if (
            inventory == 0 || askPrice == 0 || minimumFill == 0 || maxBuybackPrice == 0 || windowSeconds == 0
                || windowSeconds > MAX_WINDOW
        ) revert InvalidQuote();

        revision = quotes[msg.sender].revision + 1;
        quotes[msg.sender] =
            Quote(inventory, askPrice, minimumFill, maxBuybackPrice, windowSeconds, revision, hedgeEnabled);
        emit QuoteUpdated(msg.sender, revision, inventory);
    }

    function cancelQuote() external {
        Quote storage quote = quotes[msg.sender];
        if (quote.inventory == 0) revert InvalidQuote();
        quote.inventory = 0;
        emit QuoteUpdated(msg.sender, ++quote.revision, 0);
    }

    function claimDemoEth() external nonReentrant {
        if (claimedDemoEth[msg.sender]) revert DemoEthAlreadyClaimed();
        claimedDemoEth[msg.sender] = true;
        demoEth.safeTransfer(msg.sender, DEMO_ETH_CLAIM);
    }

    function fillQuote(address maker, uint64 expectedRevision, uint128 amountOut)
        external
        nonReentrant
        returns (bytes32 fillId)
    {
        Quote memory quote = quotes[maker];
        if (expectedRevision != quote.revision) revert QuoteChanged();
        if (amountOut == 0 || amountOut > quote.inventory) revert InvalidFillSize();

        quotes[maker].inventory = quote.inventory - amountOut;
        fillId = keccak256(abi.encode(block.chainid, address(this), ++fillCount));
        uint256 saleProceeds = Math.ceilDiv(uint256(amountOut) * quote.askPrice, 1 ether);
        demoUsd.safeTransferFrom(msg.sender, maker, saleProceeds);
        demoEth.safeTransferFrom(maker, msg.sender, amountOut);

        _recordFill(fillId, maker, amountOut, saleProceeds, quote);
    }

    function _recordFill(bytes32 fillId, address maker, uint128 amountOut, uint256 saleProceeds, Quote memory quote)
        private
    {
        Decision decision = Decision.Disabled;
        if (quote.hedgeEnabled) decision = amountOut >= quote.minimumFill ? Decision.Eligible : Decision.BelowMinimum;
        uint256 maxSpend = uint256(amountOut) * quote.maxBuybackPrice / 1 ether;
        emit MakerQuoteFilled(
            fillId,
            maker,
            uint8(decision),
            msg.sender,
            amountOut,
            saleProceeds,
            maxSpend,
            uint64(block.timestamp) + quote.windowSeconds,
            quote.revision,
            quote.minimumFill
        );
    }
}
