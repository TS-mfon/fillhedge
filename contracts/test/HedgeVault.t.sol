// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AbstractCallback} from "reactive-lib-omni/base/AbstractCallback.sol";
import {AbstractPayer} from "reactive-lib-omni/base/AbstractPayer.sol";
import {DemoToken} from "../src/DemoToken.sol";
import {HedgeVault} from "../src/HedgeVault.sol";
import {TestSupport, Vm} from "./TestSupport.sol";

contract MockSwapRouter02 {
    struct ExactOutputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 amountOut;
        uint256 amountInMaximum;
        uint160 sqrtPriceLimitX96;
    }

    uint256 private immutable price;
    uint256 public swaps;
    bool private exhaustGas;

    constructor(uint256 price_) {
        price = price_;
    }

    function exhaustSwapGas() external {
        exhaustGas = true;
    }

    function exactOutputSingle(ExactOutputSingleParams calldata params) external returns (uint256) {
        if (exhaustGas) {
            assembly ("memory-safe") {
                invalid()
            }
        }
        require(params.fee == 3000 && params.sqrtPriceLimitX96 == 0, "pool parameters");
        require(price <= params.amountInMaximum, "spend cap");
        require(IERC20(params.tokenIn).allowance(msg.sender, address(this)) == params.amountInMaximum, "approval cap");
        ++swaps;
        require(IERC20(params.tokenIn).transferFrom(msg.sender, address(this), price), "router input");
        require(IERC20(params.tokenOut).transfer(params.recipient, params.amountOut), "router output");
        return price;
    }
}

contract HedgeVaultTest is TestSupport {
    address private constant CALLBACK_PROXY = address(0xCA11BAC);
    address private constant REACTIVE = address(0x777);
    address private constant MAKER = address(0xA11CE);
    uint64 private constant DEADLINE = 1_800_000_010;
    bytes32 private constant FILL_ID = keccak256("origin fill");
    bytes32 private constant ORIGIN_TX_HASH = keccak256("origin transaction");
    bytes32 private constant HEDGE_RESULT = keccak256("HedgeResult(bytes32,bytes32,uint8,uint256,uint256)");

    DemoToken private demoEth;
    DemoToken private demoUsd;
    MockSwapRouter02 private router;
    HedgeVault private vault;

    function setUp() public {
        demoEth = new DemoToken("DemoETH", "DemoETH", 18, address(this));
        demoUsd = new DemoToken("DemoUSD", "DemoUSD", 6, address(this));
        router = new MockSwapRouter02(2_000e6);
        vault = new HedgeVault(CALLBACK_PROXY, REACTIVE, address(router), address(demoEth), address(demoUsd), MAKER);
        demoEth.mint(address(router), 10 ether);
        vm.warp(DEADLINE);
    }

    function testBuysExactlyOneDemoEthOnceWithinTheSpendCap() public {
        demoUsd.mint(address(vault), 4_100e6);
        assertResult(2_030e6, 1, 1 ether, 2_000e6);

        require(demoEth.balanceOf(MAKER) == 1 ether, "maker received hedge output");
        require(demoUsd.balanceOf(address(vault)) == 2_100e6, "reserve pays actual price");
        require(demoUsd.allowance(address(vault), address(router)) == 0, "allowance reset");

        vm.recordLogs();
        vm.prank(CALLBACK_PROXY);
        vault.executeHedge(REACTIVE, FILL_ID, keccak256("different hash"), 1 ether, 2_030e6, DEADLINE);
        require(vm.getRecordedLogs().length == 0, "duplicate emits no result");
        require(router.swaps() == 1 && demoEth.balanceOf(MAKER) == 1 ether, "duplicate cannot swap");
    }

    function testOnlyTheProxyCanSubmitCallbacks() public {
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, address(this), CALLBACK_PROXY));
        vault.executeHedge(REACTIVE, FILL_ID, ORIGIN_TX_HASH, 1 ether, 2_030e6, DEADLINE);
    }

    function testProxyCannotSubmitCallbacksForAnotherReactor() public {
        address stranger = address(0x99);
        vm.expectRevert(abi.encodeWithSelector(AbstractCallback.CallbackNotAuthorized.selector, stranger, REACTIVE));
        vm.prank(CALLBACK_PROXY);
        vault.executeHedge(stranger, FILL_ID, ORIGIN_TX_HASH, 1 ether, 2_030e6, DEADLINE);
    }

    function testExpiredHedgeCannotSpendTheReserve() public {
        demoUsd.mint(address(vault), 4_100e6);
        vm.warp(DEADLINE + 1);
        assertResult(2_030e6, 2, 0, 0);
        require(demoUsd.balanceOf(address(vault)) == 4_100e6, "expired reserve remains intact");
        require(router.swaps() == 0, "expired hedge skipped the router");
    }

    function testInsufficientReserveIsTerminalEvenAfterRefunding() public {
        demoUsd.mint(address(vault), 2_029e6);
        assertResult(2_030e6, 3, 0, 0);
        demoUsd.mint(address(vault), 10e6);

        vm.prank(CALLBACK_PROXY);
        vault.executeHedge(REACTIVE, FILL_ID, ORIGIN_TX_HASH, 1 ether, 2_030e6, DEADLINE);
        require(demoUsd.balanceOf(address(vault)) == 2_039e6, "terminal hedge cannot spend after funding");
        require(router.swaps() == 0, "underfunded hedge skipped the router");
    }

    function testSpendCapRejectionRecordsAResultAndClearsApproval() public {
        demoUsd.mint(address(vault), 4_100e6);
        assertResult(1_950e6, 4, 0, 0);
        require(demoUsd.balanceOf(address(vault)) == 4_100e6, "rejected reserve remains intact");
        require(demoUsd.allowance(address(vault), address(router)) == 0, "rejected allowance reset");
        require(demoEth.balanceOf(MAKER) == 0, "maker did not receive hedge output");
    }

    function testCanRecordARejectionWhenTheRouterConsumesItsGasBudget() public {
        demoUsd.mint(address(vault), 4_100e6);
        router.exhaustSwapGas();

        vm.prank(CALLBACK_PROXY);
        vault.executeHedge{gas: 350_000}(REACTIVE, FILL_ID, ORIGIN_TX_HASH, 1 ether, 2_030e6, DEADLINE);

        require(uint8(vault.outcomes(FILL_ID)) == 4, "terminal rejection recorded");
        require(demoUsd.allowance(address(vault), address(router)) == 0, "allowance cleared");
        require(demoUsd.balanceOf(address(vault)) == 4_100e6, "reserve intact");
    }

    function testCallbackProxyCanCollectNativeGasFees() public {
        vm.deal(address(this), 1 ether);
        (bool funded,) = address(vault).call{value: 1 ether}("");
        require(funded, "native funding received");
        require(vault.callbackProxy() == CALLBACK_PROXY && vault.reactive() == REACTIVE, "Omni identities");

        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, address(this), CALLBACK_PROXY));
        vault.pay(0.1 ether);

        uint256 previousBalance = CALLBACK_PROXY.balance;
        vm.prank(CALLBACK_PROXY);
        vault.pay(0.1 ether);
        require(CALLBACK_PROXY.balance == previousBalance + 0.1 ether, "callback gas provider paid");
        require(address(vault).balance == 0.9 ether, "remaining callback gas funds");
    }

    function assertResult(uint256 maxSpend, uint8 expectedOutcome, uint256 expectedBought, uint256 expectedSpent)
        private
    {
        vm.recordLogs();
        vm.prank(CALLBACK_PROXY);
        vault.executeHedge(REACTIVE, FILL_ID, ORIGIN_TX_HASH, 1 ether, maxSpend, DEADLINE);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        Vm.Log memory entry = logs[logs.length - 1];
        require(entry.emitter == address(vault) && entry.topics[0] == HEDGE_RESULT, "vault emitted hedge result");
        require(entry.topics[1] == FILL_ID && entry.topics[2] == ORIGIN_TX_HASH, "origin identifiers");
        (uint8 outcome, uint256 amountBought, uint256 amountSpent) = abi.decode(entry.data, (uint8, uint256, uint256));
        require(outcome == expectedOutcome && uint8(vault.outcomes(FILL_ID)) == outcome, "recorded outcome");
        require(amountBought == expectedBought && amountSpent == expectedSpent, "hedge result amounts");
    }
}
