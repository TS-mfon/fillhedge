// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {DemoToken} from "../src/DemoToken.sol";
import {QuoteDesk} from "../src/QuoteDesk.sol";
import {TestSupport, Vm} from "./TestSupport.sol";

contract QuoteDeskTest is TestSupport {
    address private constant BUYER = address(0xB0B);
    address private constant MAKER = address(0xA11CE);
    bytes32 private constant QUOTE_FILLED =
        keccak256("QuoteFilled(bytes32,address,uint8,uint256,uint256,uint256,uint64)");

    DemoToken private demoEth;
    DemoToken private demoUsd;
    QuoteDesk private desk;

    function setUp() public {
        demoEth = new DemoToken("DemoETH", "DemoETH", 18, address(this));
        demoUsd = new DemoToken("DemoUSD", "DemoUSD", 6, address(this));
        desk = new QuoteDesk(address(demoEth), address(demoUsd), MAKER);
        demoEth.mint(address(desk), 5 ether);
        demoUsd.mint(address(desk), 50_000e6);
        vm.chainId(84532);
        vm.warp(1_800_000_000);
    }

    function testBuyerCanClaimDemoDollarsAndFillBothQuoteScenarios() public {
        vm.prank(BUYER);
        desk.claimDemoUsd();
        require(demoUsd.balanceOf(BUYER) == 5_000e6, "faucet amount");
        require(demoUsd.decimals() == 6 && demoEth.decimals() == 18, "token decimals");

        vm.prank(BUYER);
        demoUsd.approve(address(desk), 4_100e6);
        bytes32 first = fill(0, 2_030e6);
        bytes32 second = fill(1, 1_950e6);

        require(first != bytes32(0) && first != second, "unique fill IDs");
        require(demoUsd.balanceOf(BUYER) == 900e6, "buyer dollars after two fills");
        require(demoUsd.balanceOf(MAKER) == 4_100e6, "maker sale proceeds");
        require(demoEth.balanceOf(BUYER) == 2 ether, "buyer got two DemoETH");
        require(demoEth.balanceOf(address(desk)) == 3 ether, "desk inventory");
    }

    function testFaucetAllocatesOneClaimPerBuyer() public {
        vm.prank(BUYER);
        desk.claimDemoUsd();
        require(desk.hasClaimedDemoUsd(BUYER), "claim recorded");

        vm.expectRevert(QuoteDesk.DemoUsdAlreadyClaimed.selector);
        vm.prank(BUYER);
        desk.claimDemoUsd();

        desk.claimDemoUsd();
        require(demoUsd.balanceOf(BUYER) == 5_000e6 && demoUsd.balanceOf(address(this)) == 5_000e6, "separate claims");
    }

    function testUnknownScenarioCannotFill() public {
        vm.expectRevert(QuoteDesk.UnknownScenario.selector);
        vm.prank(BUYER);
        desk.fillQuote(2);
        require(desk.fillCount() == 0, "no fill recorded");
    }

    function testFillRollsBackSaleProceedsIfDeskHasNoInventory() public {
        QuoteDesk emptyDesk = new QuoteDesk(address(demoEth), address(demoUsd), MAKER);
        demoUsd.mint(BUYER, 2_050e6);
        vm.prank(BUYER);
        demoUsd.approve(address(emptyDesk), 2_050e6);

        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, address(emptyDesk), 0, 1 ether)
        );
        vm.prank(BUYER);
        emptyDesk.fillQuote(0);
        require(demoUsd.balanceOf(BUYER) == 2_050e6 && demoUsd.balanceOf(MAKER) == 0, "sale rolled back");
        require(emptyDesk.fillCount() == 0, "fill counter rolled back");
    }

    function testOnlyTheTokenIssuerCanMint() public {
        vm.expectRevert(DemoToken.UnauthorizedIssuer.selector);
        vm.prank(BUYER);
        demoUsd.mint(BUYER, 2_050e6);
    }

    function fill(uint8 scenario, uint256 expectedMaxSpend) private returns (bytes32 fillId) {
        vm.recordLogs();
        vm.prank(BUYER);
        fillId = desk.fillQuote(scenario);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        Vm.Log memory entry = logs[logs.length - 1];
        require(entry.emitter == address(desk), "desk emitted quote fill");
        require(entry.topics[0] == QUOTE_FILLED, "quote fill signature");
        require(entry.topics[1] == fillId, "fill ID topic");
        require(entry.topics[2] == bytes32(uint256(uint160(BUYER))), "indexed buyer");
        require(entry.topics[3] == bytes32(uint256(scenario)), "indexed scenario");
        (uint256 amountOut, uint256 saleProceeds, uint256 maxSpend, uint64 deadline) =
            abi.decode(entry.data, (uint256, uint256, uint256, uint64));
        require(amountOut == 1 ether && saleProceeds == 2_050e6, "quote amounts");
        require(maxSpend == expectedMaxSpend, "scenario cap");
        require(deadline == 1_800_000_010, "ten-second deadline");
    }
}
