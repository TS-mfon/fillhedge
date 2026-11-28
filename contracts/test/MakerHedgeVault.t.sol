// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {AbstractCallback} from "reactive-lib-omni/base/AbstractCallback.sol";
import {AbstractPayer} from "reactive-lib-omni/base/AbstractPayer.sol";
import {DemoToken} from "../src/DemoToken.sol";
import {MakerHedgeVault} from "../src/MakerHedgeVault.sol";
import {MockSwapRouter02} from "./HedgeVault.t.sol";
import {TestSupport} from "./TestSupport.sol";

contract MakerHedgeVaultTest is TestSupport {
    address private constant PROXY = address(0xCA11BAC);
    address private constant REACTOR = address(0x777);
    address private constant MAKER = address(0xA11CE);
    address private constant OTHER_MAKER = address(0xB0B);
    bytes32 private constant ORIGIN_TX = keccak256("origin tx");
    bytes32 private constant FILL_ID = keccak256("maker fill");
    uint64 private constant DEADLINE = 1_800_000_010;

    DemoToken private demoEth;
    DemoToken private demoUsd;
    MockSwapRouter02 private router;
    MakerHedgeVault private vault;

    function setUp() public {
        demoEth = new DemoToken("DemoETH", "DemoETH", 18, address(this));
        demoUsd = new DemoToken("DemoUSD", "DemoUSD", 6, address(this));
        router = new MockSwapRouter02(2_000e6);
        vault = new MakerHedgeVault(PROXY, REACTOR, address(router), address(demoEth), address(demoUsd));
        demoEth.mint(address(router), 2 ether);
        demoUsd.mint(address(this), 10_000e6);
        demoUsd.approve(address(vault), 10_000e6);
        vault.fundDemoFaucet(10_000e6);
        vm.warp(DEADLINE);
    }

    function testBuybackCreditsTheMakerAndDebitsOnlyTheirReserveOnce() public {
        vm.prank(MAKER);
        vault.claimDemoReserve();
        vm.prank(OTHER_MAKER);
        vault.claimDemoReserve();
        require(vault.faucetBalance() == 0, "claims used faucet funds");

        callback(MAKER, FILL_ID, 2_030e6);
        callback(MAKER, FILL_ID, 2_030e6);

        require(uint8(vault.outcomes(FILL_ID)) == 1, "executed");
        require(vault.reserves(MAKER) == 3_000e6, "only actual cost charged");
        require(vault.reserves(OTHER_MAKER) == 5_000e6, "other maker reserve preserved");
        require(demoEth.balanceOf(MAKER) == 1 ether && router.swaps() == 1, "paid output once");
        require(demoUsd.allowance(address(vault), address(router)) == 0, "swap allowance cleared");
    }

    function testOnlyAuthenticatedCallbackCanAttemptARouterSwap() public {
        vm.prank(MAKER);
        vault.claimDemoReserve();
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, address(this), PROXY));
        vault.executeHedge(REACTOR, MAKER, FILL_ID, ORIGIN_TX, 1 ether, 2_030e6, DEADLINE);
        vm.expectRevert(abi.encodeWithSelector(AbstractCallback.CallbackNotAuthorized.selector, OTHER_MAKER, REACTOR));
        vm.prank(PROXY);
        vault.executeHedge(OTHER_MAKER, MAKER, FILL_ID, ORIGIN_TX, 1 ether, 2_030e6, DEADLINE);
        require(router.swaps() == 0 && vault.reserves(MAKER) == 5_000e6, "unauthorized callback cannot debit reserve");
    }

    function testDepositAndWithdrawalStayWithTheOwner() public {
        demoUsd.mint(MAKER, 550e6);
        vm.prank(MAKER);
        demoUsd.approve(address(vault), 550e6);
        vm.prank(MAKER);
        vault.deposit(550e6);
        vm.expectRevert(MakerHedgeVault.InsufficientReserve.selector);
        vm.prank(OTHER_MAKER);
        vault.withdraw(1);
        vm.prank(MAKER);
        vault.withdraw(150e6);
        require(vault.reserves(MAKER) == 400e6 && demoUsd.balanceOf(MAKER) == 150e6, "maker owns deposited balance");
        require(vault.faucetBalance() == 10_000e6, "maker deposit is separate from demo grants");
    }

    function testCapTimeoutAndMissingReserveLeaveFundsUnspent() public {
        bytes32 noReserve = keccak256("no reserve");
        bytes32 expired = keccak256("expired");
        vm.prank(MAKER);
        vault.claimDemoReserve();

        callback(OTHER_MAKER, noReserve, 2_030e6);
        callback(MAKER, FILL_ID, 1_950e6);
        vm.warp(DEADLINE + 1);
        callback(MAKER, expired, 2_030e6);

        require(uint8(vault.outcomes(noReserve)) == 3, "maker has no reserve");
        require(uint8(vault.outcomes(FILL_ID)) == 4, "router above cap");
        require(uint8(vault.outcomes(expired)) == 2, "deadline elapsed");
        require(vault.reserves(MAKER) == 5_000e6 && vault.faucetBalance() == 5_000e6, "no reserve debits");
        require(demoUsd.allowance(address(vault), address(router)) == 0 && router.swaps() == 0, "no authorized spend");
    }

    function callback(address maker, bytes32 fillId, uint256 maxSpend) private {
        vm.prank(PROXY);
        vault.executeHedge(REACTOR, maker, fillId, ORIGIN_TX, 1 ether, maxSpend, DEADLINE);
    }
}
