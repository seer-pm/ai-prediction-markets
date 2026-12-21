import { useEffect, useState } from "react";

/** True once `isOn` has lasted this long: what is over in a moment is not worth a line that comes and goes */
export function useLasting(isOn: boolean, ms: number) {
  const [hasLasted, setHasLasted] = useState(false);
  useEffect(() => {
    if (!isOn) return;
    const timer = setTimeout(() => setHasLasted(true), ms);
    return () => {
      clearTimeout(timer);
      setHasLasted(false);
    };
  }, [isOn, ms]);
  return isOn && hasLasted;
}
