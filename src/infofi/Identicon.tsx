/** The winner's wallet mark (infofi.js identicon): a 5x5 mirrored grid read from the address bytes */
export function Identicon({ address }: { address: string }) {
  const hex = String(address || "").replace(/^0x/i, "");
  const on = (r: number, c: number) => {
    const b = parseInt(hex.substr((r * 3 + c + 2) * 2, 2), 16);
    return Number.isFinite(b) && b % 2 === 0;
  };
  const cells = [];
  for (let r = 0; r < 5; r++)
    for (let c = 0; c < 5; c++)
      if (on(r, c < 3 ? c : 4 - c))
        cells.push(<rect key={r * 5 + c} className="on" x={(2 + c * 3.2).toFixed(1)} y={(2 + r * 3.2).toFixed(1)} width="3.2" height="3.2" />);
  return (
    <svg className="if-ident" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <rect className="bg" width="20" height="20" rx="4" />
      {cells}
    </svg>
  );
}
