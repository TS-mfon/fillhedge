// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AbstractReactive} from "reactive-lib-omni/base/AbstractReactive.sol";
import {ISystemContract} from "reactive-lib-omni/interfaces/ISystemContract.sol";
import {WalletRefillVault} from "./WalletRefillVault.sol";

contract WalletRefillReactor is AbstractReactive {
    error InvalidConfiguration();

    uint64 public constant CALLBACK_GAS_LIMIT = 250_000;
    uint256 private immutable ruleConfiguredTopic = uint256(WalletRefillVault.RuleConfigured.selector);
    uint256 private immutable transferTopic = uint256(IERC20.Transfer.selector);

    struct Registration {
        uint256 version;
        uint256 fromBlock;
        bool enabled;
    }

    uint256 public immutable baseChainId;
    address public immutable token;
    address public immutable vault;
    mapping(address wallet => Registration) public registrations;
    mapping(bytes32 transferId => bool seen) public requested;

    event RuleRegistered(address indexed wallet, uint256 indexed version, bool enabled);
    event RefillRequested(
        bytes32 indexed originTxHash,
        uint256 indexed originLogIndex,
        address indexed wallet,
        uint256 originBlock,
        uint256 version
    );

    constructor(uint256 baseChainId_, address token_, address vault_) payable {
        if (baseChainId_ == 0 || token_ == address(0) || vault_ == address(0)) revert InvalidConfiguration();
        baseChainId = baseChainId_;
        token = token_;
        vault = vault_;
        SYSTEM.subscribe(baseChainId_, vault_, ruleConfiguredTopic, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
    }

    function react(LogRecord calldata log) external override onlySystem {
        if (log.chainId != baseChainId) return;
        if (log.contractAddress == vault && log.topic0 == ruleConfiguredTopic) {
            registerRule(log);
        } else if (log.contractAddress == token && log.topic0 == transferTopic) {
            requestRefill(log);
        }
    }

    function registerRule(LogRecord calldata log) private {
        address wallet = address(uint160(log.topic1));
        (uint256 version, bool enabled) = abi.decode(log.data, (uint256, bool));
        Registration memory previous = registrations[wallet];
        if (version <= previous.version) return;

        if (enabled && !previous.enabled) {
            SYSTEM.subscribe(baseChainId, token, transferTopic, log.topic1, REACTIVE_IGNORE, REACTIVE_IGNORE);
        } else if (!enabled && previous.enabled) {
            SYSTEM.unsubscribe(baseChainId, token, transferTopic, log.topic1, REACTIVE_IGNORE, REACTIVE_IGNORE);
        }
        registrations[wallet] = Registration(version, log.blockNumber, enabled);
        emit RuleRegistered(wallet, version, enabled);
    }

    function requestRefill(LogRecord calldata log) private {
        address wallet = address(uint160(log.topic1));
        address recipient = address(uint160(log.topic2));
        if (wallet == address(0) || recipient == address(0) || recipient == wallet || recipient == vault) return;
        if (abi.decode(log.data, (uint256)) == 0) return;

        Registration memory rule = registrations[wallet];
        if (!rule.enabled || log.blockNumber <= rule.fromBlock) return;

        bytes32 originTxHash = bytes32(log.txHash);
        bytes32 transferId = keccak256(abi.encode(originTxHash, log.logIndex));
        if (requested[transferId]) return;
        requested[transferId] = true;

        // The callback proxy injects this reactor into the leading address argument.
        bytes memory payload = abi.encodeCall(
            WalletRefillVault.executeRefill, (address(0), wallet, originTxHash, log.logIndex, log.blockNumber, rule.version)
        );
        SYSTEM.requestCallbackV_1_0(
            ISystemContract.CallbackConfiguration_V_1_0({
                chainId: baseChainId, recipient: vault, gasLimit: CALLBACK_GAS_LIMIT, payload: payload
            })
        );
        emit RefillRequested(originTxHash, log.logIndex, wallet, log.blockNumber, rule.version);
    }
}
