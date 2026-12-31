import { useEffect, useState } from "react";

/** `value` stayed the same for `ms`: a wait that is getting long */
export const useAfter = (ms: number, value: unknown = true) => {
  const [late, setLate] = useState<{ value: unknown }>();
  useEffect(() => {
    const id = setTimeout(() => setLate({ value }), ms);
    return () => clearTimeout(id);
  }, [ms, value]);
  return late !== undefined && late.value === value;
};
