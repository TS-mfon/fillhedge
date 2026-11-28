// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {DemoToken} from "../src/DemoToken.sol";
import {MakerQuoteDesk} from "../src/MakerQuoteDesk.sol";
import {TestSupport, Vm} from "./TestSupport.sol";

contract MakerQuoteDeskTest is TestSupport {
    address private constant MAKER = address(0xA11CE);
    address private constant BUYER = address(0xB0B);
    bytes32 private constant QUOTE_FILLED =
        keccak256("MakerQuoteFilled(bytes32,address,uint8,address,uint256,uint256,uint256,uint64,uint64,uint128)");
    uint64 private constant NOW = 1_800_000_000;

    struct Sale {
        address buyer;
        uint256 amountOut;
        uint256 proceeds;
        uint256 cap;
        uint64 deadline;
        uint64 revision;
        uint128 minimum;
    }

    DemoToken private demoEth;
    DemoToken private demoUsd;
    MakerQuoteDesk private desk;

    function setUp() public {
        demoEth = new DemoToken("DemoETH", "DemoETH", 18, address(this));
        demoUsd = new DemoToken("DemoUSD", "DemoUSD", 6, address(this));
        desk = new MakerQuoteDesk(address(demoEth), address(demoUsd));
        demoEth.mint(MAKER, 3 ether);
        demoUsd.mint(BUYER, 10_000e6);
        vm.prank(MAKER);
        demoEth.approve(address(desk), 3 ether);
        vm.prank(BUYER);
        demoUsd.approve(address(desk), 10_000e6);
        vm.chainId(84532);
        vm.warp(NOW);
    }

    function testEditingTheMinimumTurnsTheSameSizeSaleIntoATrigger() public {
        vm.prank(MAKER);
        uint64 first = desk.saveQuote(2 ether, 2_050e6, 1 ether, 2_030e6, 10, true);
        (bytes32 firstFill, Sale memory beforeEdit) = fill(first, 0.5 ether, 2);
        require(beforeEdit.proceeds == 1_025e6 && beforeEdit.minimum == 1 ether, "small sale settles below minimum");
        (uint128 remaining,,,,,,) = desk.quotes(MAKER);
        require(remaining == 1.5 ether, "partial fill consumed inventory");

        vm.prank(MAKER);
        uint64 second = desk.saveQuote(remaining, 2_060e6, 0.5 ether, 2_025e6, 20, true);
        (bytes32 secondFill, Sale memory afterEdit) = fill(second, 0.5 ether, 1);

        require(first == 1 && second == 2 && firstFill != secondFill, "revision and fill identity");
        require(afterEdit.proceeds == 1_030e6 && afterEdit.cap == 1_012.5e6, "edited price and cap snapshot");
        require(afterEdit.minimum == 0.5 ether && afterEdit.deadline == NOW + 20, "edited minimum and window");
        require(demoUsd.balanceOf(MAKER) == 2_055e6 && demoEth.balanceOf(BUYER) == 1 ether, "real sale transfers");
    }

    function testDisabledRulesStillSettleAndOldRevisionsCannotFill() public {
        vm.prank(MAKER);
        uint64 first = desk.saveQuote(2 ether, 2_050e6, 0.5 ether, 2_030e6, 10, true);
        vm.prank(MAKER);
        uint64 second = desk.saveQuote(2 ether, 2_050e6, 0.5 ether, 2_030e6, 10, false);

        vm.expectRevert(MakerQuoteDesk.QuoteChanged.selector);
        vm.prank(BUYER);
        desk.fillQuote(MAKER, first, 1 ether);
        fill(second, 1 ether, 0);

        vm.prank(MAKER);
        desk.cancelQuote();
        vm.expectRevert(MakerQuoteDesk.QuoteChanged.selector);
        vm.prank(BUYER);
        desk.fillQuote(MAKER, second, 1 ether);
        require(desk.fillCount() == 1, "only the accepted revision sold inventory");
    }

    function testRejectsAnUnsupportedWindowAndOversizedFill() public {
        vm.expectRevert(MakerQuoteDesk.InvalidQuote.selector);
        vm.prank(MAKER);
        desk.saveQuote(1 ether, 2_050e6, 0.5 ether, 2_030e6, 3_601, true);

        vm.prank(MAKER);
        uint64 revision = desk.saveQuote(1 ether, 2_050e6, 0.5 ether, 2_030e6, 3_600, true);
        vm.expectRevert(MakerQuoteDesk.InvalidFillSize.selector);
        vm.prank(BUYER);
        desk.fillQuote(MAKER, revision, 2 ether);
    }

    function testPublicInventoryClaimUsesFaucetStockOnce() public {
        demoEth.mint(address(desk), 2 ether);
        vm.prank(BUYER);
        desk.claimDemoEth();
        require(demoEth.balanceOf(BUYER) == 2 ether && desk.claimedDemoEth(BUYER), "buyer received demo allocation");
        vm.expectRevert(MakerQuoteDesk.DemoEthAlreadyClaimed.selector);
        vm.prank(BUYER);
        desk.claimDemoEth();
        require(demoEth.balanceOf(MAKER) == 3 ether, "maker inventory untouched");
    }

    function fill(uint64 revision, uint128 quantity, uint256 decision)
        private
        returns (bytes32 fillId, Sale memory sale)
    {
        vm.recordLogs();
        vm.prank(BUYER);
        fillId = desk.fillQuote(MAKER, revision, quantity);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        Vm.Log memory entry = logs[logs.length - 1];
        require(entry.emitter == address(desk) && entry.topics[0] == QUOTE_FILLED, "maker sale event");
        require(entry.topics[1] == fillId && entry.topics[2] == bytes32(uint256(uint160(MAKER))), "maker and fill");
        require(entry.topics[3] == bytes32(decision), "indexed trigger decision");
        sale = abi.decode(entry.data, (Sale));
        require(sale.buyer == BUYER && sale.amountOut == quantity && sale.revision == revision, "quote taken");
    }
}
