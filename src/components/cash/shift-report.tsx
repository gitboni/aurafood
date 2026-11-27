"use client";

// Comprobante imprimible del corte de caja (reporte X del turno).
import type { Shift } from "@/lib/types";
import type { ShiftState } from "./cash-data";
import { money } from "./cash-data";
import { cashVerdict, countTotal, DOP_DENOMINATIONS } from "@/lib/cash";

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-3 ${strong ? "font-bold text-neutral-900" : ""}`}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}
const Dashed = () => <div className="my-2 border-t border-dashed border-neutral-300" />;

export function ShiftReport({ shift, state, restaurantName }: { shift: Shift; state: ShiftState; restaurantName: string }) {
  const s = state.summary;
  const counted = Number(shift.closing_cash ?? countTotal(shift.closing_breakdown));
  const expected = Number(shift.expected_cash ?? state.expected);
  const diff = Number(shift.cash_difference ?? counted - expected);
  const verdict = cashVerdict(diff);
  const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString("es-DO", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");

  return (
    <div id="receipt-content" className="theme-light mx-auto bg-white px-5 py-5 font-mono text-[12px] leading-relaxed text-neutral-800">
      <div className="text-center">
        <p className="text-[15px] font-extrabold uppercase">{restaurantName}</p>
        <p className="mt-1 rounded bg-neutral-900 px-2 py-1 text-[12px] font-bold uppercase tracking-widest text-white print:bg-white print:text-neutral-900 print:ring-1 print:ring-neutral-900">
          Corte de caja
        </p>
      </div>
      <div className="mt-2 space-y-0.5 text-[11.5px]">
        <Row label="Cajero" value={shift.user_name ?? "—"} />
        <Row label="Apertura" value={fmt(shift.opened_at)} />
        <Row label="Cierre" value={fmt(shift.closed_at)} />
        {shift.closed_by_name && shift.closed_by_name !== shift.user_name && <Row label="Cerrado por" value={shift.closed_by_name} />}
      </div>
      <Dashed />
      <p className="text-[10.5px] uppercase tracking-wider text-neutral-500">Ventas del turno</p>
      <div className="space-y-0.5 text-[11.5px]">
        <Row label={`Órdenes cobradas`} value={String(s.orders)} />
        <Row label="Efectivo" value={money(s.cashSales)} />
        <Row label="Tarjeta" value={money(s.cardSales)} />
        <Row label="Transferencia" value={money(s.transferSales)} />
        <Row label="Total vendido" value={money(s.sales)} strong />
        {s.discounts > 0 && <Row label="Descuentos" value={`−${money(s.discounts)}`} />}
        {s.tips > 0 && <Row label="Propinas" value={money(s.tips)} />}
        {s.refunds > 0 && <Row label="Reembolsos" value={`−${money(s.refunds)}`} />}
        {s.cancelled > 0 && <Row label="Órdenes anuladas" value={String(s.cancelled)} />}
      </div>
      <Dashed />
      <p className="text-[10.5px] uppercase tracking-wider text-neutral-500">Cuadre de efectivo</p>
      <div className="space-y-0.5 text-[11.5px]">
        <Row label="Fondo inicial" value={money(shift.opening_cash)} />
        <Row label="+ Ventas en efectivo" value={money(s.cashSales)} />
        {s.cashRefunds > 0 && <Row label="− Reembolsos en efectivo" value={money(s.cashRefunds)} />}
        {state.cashIn > 0 && <Row label="+ Entradas" value={money(state.cashIn)} />}
        {state.cashOut > 0 && <Row label="− Salidas" value={money(state.cashOut)} />}
        <Row label="Esperado en caja" value={money(expected)} strong />
        <Row label="Contado" value={money(counted)} strong />
      </div>
      <div className={`mt-2 flex justify-between rounded px-2 py-1 font-bold ${verdict.kind === "ok" ? "bg-neutral-100" : "bg-neutral-900 text-white print:bg-white print:text-neutral-900 print:ring-1 print:ring-neutral-900"}`}>
        <span>{verdict.label.toUpperCase()}</span>
        <span className="tabular-nums">{diff > 0 ? "+" : ""}{money(diff)}</span>
      </div>
      {shift.closing_breakdown && Object.values(shift.closing_breakdown).some((q) => q > 0) && (
        <>
          <Dashed />
          <p className="text-[10.5px] uppercase tracking-wider text-neutral-500">Desglose del conteo</p>
          <div className="space-y-0.5 text-[11.5px]">
            {DOP_DENOMINATIONS.filter((d) => (shift.closing_breakdown?.[String(d)] ?? 0) > 0).map((d) => {
              const q = shift.closing_breakdown![String(d)];
              return <Row key={d} label={`${q} × $${d}`} value={money(q * d)} />;
            })}
          </div>
        </>
      )}
      {state.movements.length > 0 && (
        <>
          <Dashed />
          <p className="text-[10.5px] uppercase tracking-wider text-neutral-500">Entradas y salidas</p>
          <div className="space-y-0.5 text-[11px]">
            {state.movements.map((m) => (
              <Row key={m.id} label={`${m.type === "in" ? "+" : "−"} ${m.reason}`} value={money(Number(m.amount))} />
            ))}
          </div>
        </>
      )}
      {shift.notes && (
        <>
          <Dashed />
          <p className="text-[11px] italic">Notas: {shift.notes}</p>
        </>
      )}
      <div className="mt-6 grid grid-cols-2 gap-6 text-center text-[10.5px] text-neutral-500">
        <div className="border-t border-neutral-400 pt-1">Firma cajero</div>
        <div className="border-t border-neutral-400 pt-1">Firma supervisor</div>
      </div>
    </div>
  );
}
