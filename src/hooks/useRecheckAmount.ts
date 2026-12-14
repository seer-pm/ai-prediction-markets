import { useEffect } from "react";

/**
 * Checks a typed amount again when the balance it is held against changes. A form checks as one
 * types, so an amount typed before the balance was read stayed refused once it was there.
 */
export function useRecheckAmount(
  form: {
    getValues: (name: "amount") => string;
    trigger: (name: "amount") => Promise<boolean>;
  },
  balance: bigint | undefined,
  unreadable = false,
) {
  const { getValues, trigger } = form;
  useEffect(() => {
    if (getValues("amount")) void trigger("amount");
  }, [balance, unreadable, getValues, trigger]);
}
