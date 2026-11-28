// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {DemoToken} from "../src/DemoToken.sol";
import {HedgeReactor} from "../src/HedgeReactor.sol";
import {HedgeVault} from "../src/HedgeVault.sol";
import {QuoteDesk} from "../src/QuoteDesk.sol";
import {MockOmniSystem} from "./HedgeReactor.t.sol";
import {TestSupport, Vm} from "./TestSupport.sol";
import {IReactive} from "reactive-lib-omni/interfaces/IReactive.sol";
import {ISystemContract} from "reactive-lib-omni/interfaces/ISystemContract.sol";

interface FixtureVm {
    function envOr(string calldata name, bytes calldata defaultValue) external returns (bytes memory);
    function skip(bool shouldSkip) external;
}

interface PositionManager {
    struct MintParams {
        address token0;
        address token1;
        uint24 fee;
        int24 tickLower;
        int24 tickUpper;
        uint256 amount0Desired;
        uint256 amount1Desired;
        uint256 amount0Min;
        uint256 amount1Min;
        address recipient;
        uint256 deadline;
    }

    function createAndInitializePoolIfNecessary(address, address, uint24, uint160) external payable returns (address);
    function mint(MintParams calldata) external payable returns (uint256, uint128, uint256, uint256);
}

interface FixtureRouter {
    struct ExactOutputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 amountOut;
        uint256 amountInMaximum;
        uint160 sqrtPriceLimitX96;
    }

    function exactOutputSingle(ExactOutputSingleParams calldata) external payable returns (uint256);
}

contract UniswapV3Test is TestSupport {
    address private constant SYSTEM = 0x8888888888888888888888888888888888888888;
    address private constant PROXY = address(0xC011);
    address private constant BUYER = address(0xB0B);
    address private constant MAKER = address(0xA11CE);
    uint256 private constant RESERVE = 10_000e6;
    uint256 private constant MAX_SPEND = 2_030e6;
    bytes32 private constant ORIGIN_TX = bytes32(uint256(42));

    DemoToken private demoEth;
    DemoToken private demoUsd;
    QuoteDesk private desk;
    HedgeReactor private reactor;
    HedgeVault private vault;
    FixtureRouter private router;

    function setUp() public {
        FixtureVm fixtureVm = FixtureVm(address(vm));
        bytes memory factoryCode = fixtureVm.envOr("FILLHEDGE_V3_FACTORY_BYTECODE", hex"");
        fixtureVm.skip(factoryCode.length == 0);

        demoEth = new DemoToken("DemoETH", "DemoETH", 18, address(this));
        demoUsd = new DemoToken("DemoUSD", "DemoUSD", 6, address(this));
        address factory = createContract(factoryCode);
        PositionManager manager = PositionManager(
            createContract(
                abi.encodePacked(
                    fixtureVm.envOr("FILLHEDGE_V3_POSITION_MANAGER_BYTECODE", hex""),
                    abi.encode(factory, address(demoEth), address(0))
                )
            )
        );
        router = FixtureRouter(
            createContract(
                abi.encodePacked(
                    fixtureVm.envOr("FILLHEDGE_V3_ROUTER_BYTECODE", hex""),
                    abi.encode(address(0), factory, address(manager), address(demoEth))
                )
            )
        );

        seedPool(manager);
        desk = new QuoteDesk(address(demoEth), address(demoUsd), MAKER);
        vm.etch(SYSTEM, address(new MockOmniSystem()).code);
        reactor = new HedgeReactor(84532, address(desk), 1301, address(this));
        vault = new HedgeVault(PROXY, address(reactor), address(router), address(demoEth), address(demoUsd), MAKER);
        reactor.setCallback(address(vault));
        demoEth.mint(address(desk), 5 ether);
        demoUsd.mint(address(desk), 10_000e6);
        demoUsd.mint(address(vault), RESERVE);
    }

    function testBaseSaleIsHedgedByAnExactOutputSwapAgainstSeededUniswapV3() public {
        bytes32 fillId = fillQuote();
        deliverHedge();

        uint256 spent = RESERVE - demoUsd.balanceOf(address(vault));
        require(uint8(vault.outcomes(fillId)) == 1, "hedge executed");
        require(demoEth.balanceOf(BUYER) == 1 ether, "buyer received the quote");
        require(demoEth.balanceOf(MAKER) == 1 ether, "hedge bought the exact sold amount for the maker");
        require(demoUsd.balanceOf(MAKER) == 2_050e6, "maker received sale proceeds");
        require(spent > 2_000e6 && spent <= MAX_SPEND, "swap fee and cap");
        require(demoUsd.allowance(address(vault), address(router)) == 0, "router approval cleared");
    }

    function testCompetingSwapOnRealUniswapV3MakesTheSameHedgeTooExpensive() public {
        bytes32 fillId = fillQuote();
        demoUsd.mint(address(this), 500_000e6);
        demoUsd.approve(address(router), 500_000e6);
        router.exactOutputSingle(
            FixtureRouter.ExactOutputSingleParams({
                tokenIn: address(demoUsd),
                tokenOut: address(demoEth),
                fee: 3000,
                recipient: address(this),
                amountOut: 200 ether,
                amountInMaximum: 500_000e6,
                sqrtPriceLimitX96: 0
            })
        );
        deliverHedge();

        require(uint8(vault.outcomes(fillId)) == 4, "repriced hedge rejected");
        require(demoEth.balanceOf(BUYER) == 1 ether, "base sale still settled");
        require(demoEth.balanceOf(MAKER) == 0, "no buyback");
        require(demoUsd.balanceOf(address(vault)) == RESERVE, "reserve untouched");
        require(demoUsd.allowance(address(vault), address(router)) == 0, "router approval cleared");
    }

    function seedPool(PositionManager manager) private {
        bool ethFirst = address(demoEth) < address(demoUsd);
        (address token0, address token1) =
            ethFirst ? (address(demoEth), address(demoUsd)) : (address(demoUsd), address(demoEth));
        uint160 sqrtPrice = ethFirst ? 3_543_191_142_285_914_205_922_034 : 1_771_595_571_142_957_102_961_017_161_607_260;
        manager.createAndInitializePoolIfNecessary(token0, token1, 3000, sqrtPrice);

        uint256 ethSeed = 10_000 ether;
        uint256 usdSeed = 20_000_000e6;
        demoEth.mint(address(this), ethSeed);
        demoUsd.mint(address(this), usdSeed);
        demoEth.approve(address(manager), ethSeed);
        demoUsd.approve(address(manager), usdSeed);
        (, uint128 liquidity,,) = manager.mint(
            PositionManager.MintParams({
                token0: token0,
                token1: token1,
                fee: 3000,
                tickLower: -887220,
                tickUpper: 887220,
                amount0Desired: ethFirst ? ethSeed : usdSeed,
                amount1Desired: ethFirst ? usdSeed : ethSeed,
                amount0Min: 0,
                amount1Min: 0,
                recipient: address(this),
                deadline: block.timestamp
            })
        );
        require(liquidity > 0, "pool is funded");
    }

    function fillQuote() private returns (bytes32 fillId) {
        vm.prank(BUYER);
        desk.claimDemoUsd();
        vm.prank(BUYER);
        demoUsd.approve(address(desk), 2_050e6);

        vm.chainId(84532);
        vm.recordLogs();
        vm.prank(BUYER);
        fillId = desk.fillQuote(0);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        Vm.Log memory entry = logs[logs.length - 1];

        vm.chainId(5318007);
        vm.prank(SYSTEM);
        reactor.react(
            IReactive.LogRecord({
                chainId: 84532,
                contractAddress: entry.emitter,
                topic0: uint256(entry.topics[0]),
                topic1: uint256(entry.topics[1]),
                topic2: uint256(entry.topics[2]),
                topic3: uint256(entry.topics[3]),
                data: entry.data,
                blockNumber: block.number,
                opCode: entry.topics.length,
                blockHash: 1,
                txHash: uint256(ORIGIN_TX),
                logIndex: logs.length - 1
            })
        );
    }

    function deliverHedge() private {
        ISystemContract.CallbackConfiguration_V_1_0 memory request = MockOmniSystem(SYSTEM).lastRequest();
        require(request.chainId == 1301 && request.recipient == address(vault), "request targets the vault");
        bytes memory payload = request.payload;
        address sender = address(reactor);
        assembly ("memory-safe") {
            mstore(add(payload, 0x24), sender)
        }
        vm.chainId(1301);
        vm.prank(PROXY);
        (bool delivered,) = request.recipient.call{gas: 350_000}(payload);
        require(delivered, "typed callback completed within the gas budget");
    }

    function createContract(bytes memory code) private returns (address deployed) {
        assembly ("memory-safe") {
            deployed := create(0, add(code, 0x20), mload(code))
        }
        require(deployed.code.length > 0, "fixture deployment failed");
    }
}
