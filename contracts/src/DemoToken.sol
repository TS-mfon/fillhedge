// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

contract DemoToken is ERC20 {
    error ZeroAddress();
    error UnauthorizedIssuer();

    uint8 private immutable tokenDecimals;
    address public immutable issuer;

    constructor(string memory name, string memory symbol, uint8 decimals_, address issuer_) ERC20(name, symbol) {
        if (issuer_ == address(0)) revert ZeroAddress();
        tokenDecimals = decimals_;
        issuer = issuer_;
    }

    function decimals() public view override returns (uint8) {
        return tokenDecimals;
    }

    function mint(address recipient, uint256 amount) external {
        if (msg.sender != issuer) revert UnauthorizedIssuer();
        _mint(recipient, amount);
    }
}
