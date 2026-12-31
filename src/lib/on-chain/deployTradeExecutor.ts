import { CreateCallAbi } from "@/abis/CreateCallAbi";
import { OldTradeExecutorBytecode, TradeExecutorBytecode } from "@/abis/TradeExecutorAbi";
import { config } from "@/config/wagmi";
import { formatBytecode } from "@/utils/common";
import { CHAIN_ID, CREATE_FACTORIES } from "@/utils/constants";
import { writeContract } from "@/utils/onOptimism";
import { getBytecode } from "@wagmi/core";
import { Address, encodeAbiParameters, Hex } from "viem";
import { toastifyTx } from "../toastify";
import { generateSalt, predictFactoryAddress } from "./tradeWalletAddress";

interface FactoryDeployParams {
  factoryAddress: Address;
  ownerAddress: Address;
  bytecode: Hex;
  constructorData: Hex;
}

async function checkContractCreated({
  factoryAddress,
  ownerAddress,
  bytecode,
  constructorData,
}: Omit<FactoryDeployParams, "supports7702">) {
  const deploymentData = `${bytecode}${constructorData.slice(2)}` as Hex;
  const salt = generateSalt(ownerAddress);

  // Predict contract address
  const predictedAddress = predictFactoryAddress({
    factoryAddress,
    salt,
    deploymentData,
  });

  // Check if already deployed
  const code = await getBytecode(config, {
    address: predictedAddress,
    chainId: CHAIN_ID,
  });

  if (code && code !== "0x") {
    return { isCreated: true, predictedAddress };
  }
  return { isCreated: false };
}

async function checkAndDeployWithFactory({
  factoryAddress,
  ownerAddress,
  bytecode,
  constructorData,
}: FactoryDeployParams) {
  const deploymentData = `${bytecode}${constructorData.slice(2)}` as Hex;
  const salt = generateSalt(ownerAddress);

  // Predict contract address
  const predictedAddress = predictFactoryAddress({
    factoryAddress,
    salt,
    deploymentData,
  });

  // Check if already deployed
  const { isCreated } = await checkContractCreated({
    factoryAddress,
    ownerAddress,
    bytecode,
    constructorData,
  });

  if (isCreated) {
    return { predictedAddress };
  }

  const result = await toastifyTx(
    () =>
      writeContract("create")(config, {
        account: ownerAddress,
        address: factoryAddress,
        abi: CreateCallAbi,
        functionName: "performCreate2",
        args: [0n, deploymentData, salt],
        chainId: CHAIN_ID,
      }),
    {
      of: "create",
      txSent: { title: "Creating your trade wallet..." },
      txSuccess: { title: "Your trade wallet is ready" },
    }
  );
  if (!result.status) {
    throw result.error;
  }

  return { predictedAddress };
}

export async function initTradeExecutor(account: Address) {
  const constructorData = encodeAbiParameters([{ type: "address" }], [account]);
  return await checkAndDeployWithFactory({
    factoryAddress: CREATE_FACTORIES[CHAIN_ID],
    ownerAddress: account,
    bytecode: formatBytecode(TradeExecutorBytecode),
    constructorData,
  });
}

export async function checkTradeExecutorCreated(account: Address) {
  const constructorData = encodeAbiParameters([{ type: "address" }], [account]);
  return await checkContractCreated({
    factoryAddress: CREATE_FACTORIES[CHAIN_ID],
    ownerAddress: account,
    bytecode: formatBytecode(TradeExecutorBytecode),
    constructorData,
  });
}

export async function checkOldTradeExecutorCreated(account: Address) {
  const constructorData = encodeAbiParameters([{ type: "address" }], [account]);
  return await checkContractCreated({
    factoryAddress: CREATE_FACTORIES[CHAIN_ID],
    ownerAddress: account,
    bytecode: formatBytecode(OldTradeExecutorBytecode),
    constructorData,
  });
}
