/** One number in a stats grid (team offense/defense on the game and season stats pages). */
export default function StatTile({
  label,
  value,
  sub,
  accent = false,
}: {
  label: string;
  value: number | string;
  /** A small line under the number, e.g. "12.5 per game". */
  sub?: string;
  accent?: boolean;
}) {
  return (
    <div
      className={`rounded-xl p-4 ${
        accent ? "border-2 border-green-500 bg-gradient-to-r from-blue-50 to-green-50" : "bg-gray-50"
      }`}
    >
      <p className="text-sm font-semibold text-gray-600">{label}</p>
      <p className={`text-3xl font-bold ${accent ? "text-green-600" : "text-gray-800"}`}>{value}</p>
      {sub && <p className="mt-0.5 text-xs font-semibold text-gray-500">{sub}</p>}
    </div>
  );
}
