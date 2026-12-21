import { SALT_KEY } from "@/utils/constants";
import { encodePacked, keccak256, type Address, type Hex } from "viem";

/** Where a person's trade wallet is (CREATE2), worked out without asking a chain. */

export function generateSalt(ownerAddress: Address): Hex {
  return keccak256(encodePacked(["string", "address"], [SALT_KEY, ownerAddress]));
}

export function predictFactoryAddress({
  factoryAddress,
  salt,
  deploymentData,
}: {
  factoryAddress: Address;
  salt: Address;
  deploymentData: Hex;
}): Address {
  const initCodeHash = keccak256(deploymentData);

  const create2Input = encodePacked(
    ["bytes1", "address", "bytes32", "bytes32"],
    ["0xff", factoryAddress, salt, initCodeHash]
  );

  const hash = keccak256(create2Input);
  return `0x${hash.slice(-40)}` as Address;
}
