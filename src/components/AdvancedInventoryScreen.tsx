import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowRightLeft,
  Boxes,
  Clock,
  Download,
  PackageCheck,
  Search,
  TrendingUp,
} from 'lucide-react';
import type { Company, CompanyDataset, ScreenId, Voucher } from '../types/accounting';
import { exportRowsToExcel } from '../utils/exportUtils';
import { formatDateDisplay, formatMoney } from '../utils/money';

type AdvInvTab = 'ageing' | 'movement' | 'orders' | 'transfers';

interface AdvancedInventoryScreenProps {
  company: Company;
  dataset: CompanyDataset;
  fromDate: string;
  toDate: string;
  onNavigate?: (screen: ScreenId) => void;
  onOpenVoucher: (v: Voucher) => void;
  onBack: () => void;
}

const INVENTORY_NON_POST_CANCELLED = (v: Voucher) =>
  !v.isCancelled && !v.isOptional && v.voucherType !== 'Memorandum' && v.voucherType !== 'Optional';

function daysBetween(olderIso: string, refIso: string): number {
  const a = new Date(`${olderIso}T00:00:00`).getTime();
  const b = new Date(`${refIso}T00:00:00`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.max(0, Math.floor((b - a) / 86400000));
}

export function AdvancedInventoryScreen({
  company,
  dataset,
  fromDate,
  toDate,
  onOpenVoucher,
  onBack,
}: AdvancedInventoryScreenProps) {
  const [tab, setTab] = useState<AdvInvTab>('ageing');
  const [search, setSearch] = useState('');
  const [ageingMode, setAgeingMode] = useState<'value' | 'qty'>('value');
  const [moveView, setMoveView] = useState<'item' | 'party'>('item');
  const [moveSort, setMoveSort] = useState<'outVal' | 'outQty' | 'margin' | 'name'>('outVal');
  const [orderTypeFilter, setOrderTypeFilter] = useState<'all' | 'SO' | 'PO'>('all');
  const [orderStatusFilter, setOrderStatusFilter] = useState<'pending' | 'all' | 'completed'>('pending');

  const sym = company.currencySymbol || '₹';
  const dec = company.decimalPlaces ?? 2;
  const fmt = (paise: number) => formatMoney(paise, { symbol: sym, decimals: dec, showZero: true });
  const asOf = toDate || company.fyEnd;
  const pFrom = fromDate || company.fyStart;

  const activeVouchers = useMemo(
    () =>
      dataset.vouchers
        .filter((v) => INVENTORY_NON_POST_CANCELLED(v) && v.date <= asOf)
        .sort((a, b) => a.date.localeCompare(b.date)),
    [dataset.vouchers, asOf]
  );

  // 1. FIFO STOCK AGEING ANALYSIS
  const ageingRows = useMemo(() => {
    interface Layer {
      date: string;
      qty: number;
      ratePaise: number;
    }
    const layersByItem = new Map<string, Layer[]>();

    for (const item of dataset.stockItems) {
      const opening: Layer[] = [];
      if (item.openingQty > 0) {
        opening.push({
          date: company.fyStart || '2024-04-01',
          qty: item.openingQty,
          ratePaise: item.openingRatePaise || item.purchaseRatePaise || 0,
        });
      }
      layersByItem.set(item.id, opening);
    }

    const inwardTypes = new Set(['Purchase', 'Credit Note', 'Receipt Note', 'Material In', 'Rejections In']);
    const outwardTypes = new Set(['Sales', 'Debit Note', 'Delivery Note', 'Material Out', 'Rejections Out']);

    for (const v of activeVouchers) {
      if (!v.inventoryLines?.length) continue;
      for (const l of v.inventoryLines) {
        const layers = layersByItem.get(l.stockItemId);
        if (!layers) continue;
        const isIn =
          v.voucherType === 'Stock Journal'
            ? l.direction === 'in'
            : v.voucherType === 'Physical Stock'
              ? false
              : inwardTypes.has(v.voucherType) || (l.direction === 'in' && !outwardTypes.has(v.voucherType));
        const isOut =
          v.voucherType === 'Stock Journal'
            ? l.direction === 'out'
            : v.voucherType === 'Physical Stock'
              ? false
              : outwardTypes.has(v.voucherType) || l.direction === 'out';

        if (isIn && l.quantity > 0) {
          layers.push({
            date: v.date,
            qty: l.quantity,
            ratePaise: l.ratePaise || 0,
          });
        } else if (isOut && l.quantity > 0) {
          let rem = l.quantity;
          while (rem > 0 && layers.length > 0) {
            const head = layers[0];
            if (head.qty <= rem) {
              rem -= head.qty;
              layers.shift();
            } else {
              head.qty -= rem;
              rem = 0;
            }
          }
        }
      }
    }

    const q = search.trim().toLowerCase();
    return dataset.stockItems
      .map((item) => {
        const layers = layersByItem.get(item.id) || [];
        let b0Qty = 0, b0Val = 0;
        let b31Qty = 0, b31Val = 0;
        let b61Qty = 0, b61Val = 0;
        let b90Qty = 0, b90Val = 0;

        for (const ly of layers) {
          if (ly.qty <= 0) continue;
          const age = daysBetween(ly.date, asOf);
          const val = Math.round(ly.qty * ly.ratePaise);
          if (age <= 30) {
            b0Qty += ly.qty;
            b0Val += val;
          } else if (age <= 60) {
            b31Qty += ly.qty;
            b31Val += val;
          } else if (age <= 90) {
            b61Qty += ly.qty;
            b61Val += val;
          } else {
            b90Qty += ly.qty;
            b90Val += val;
          }
        }

        const totalQty = b0Qty + b31Qty + b61Qty + b90Qty;
        const totalVal = b0Val + b31Val + b61Val + b90Val;
        return {
          item,
          b0Qty, b0Val,
          b31Qty, b31Val,
          b61Qty, b61Val,
          b90Qty, b90Val,
          totalQty, totalVal,
          deadRatio: totalVal > 0 ? Math.round((b90Val / totalVal) * 100) : 0,
        };
      })
      .filter((r) => {
        if (r.totalQty <= 0) return false;
        if (!q) return true;
        return (
          r.item.name.toLowerCase().includes(q) ||
          (r.item.stockGroupName || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.b90Val - a.b90Val || b.totalVal - a.totalVal);
  }, [dataset.stockItems, activeVouchers, company.fyStart, asOf, search]);

  const ageingTotals = useMemo(
    () =>
      ageingRows.reduce(
        (acc, r) => ({
          b0: acc.b0 + r.b0Val,
          b31: acc.b31 + r.b31Val,
          b61: acc.b61 + r.b61Val,
          b90: acc.b90 + r.b90Val,
          total: acc.total + r.totalVal,
        }),
        { b0: 0, b31: 0, b61: 0, b90: 0, total: 0 }
      ),
    [ageingRows]
  );

  // 2. MOVEMENT ANALYSIS (Item-wise & Party-wise)
  const itemMovementRows = useMemo(() => {
    const map = new Map<
      string,
      {
        id: string;
        name: string;
        group: string;
        unit: string;
        inQty: number;
        inVal: number;
        outQty: number;
        outVal: number;
        txnCount: number;
      }
    >();
    for (const item of dataset.stockItems) {
      map.set(item.id, {
        id: item.id,
        name: item.name,
        group: item.stockGroupName || 'Primary',
        unit: item.unitSymbol || 'pcs',
        inQty: 0,
        inVal: 0,
        outQty: 0,
        outVal: 0,
        txnCount: 0,
      });
    }

    for (const v of activeVouchers) {
      if (v.date < pFrom || !v.inventoryLines?.length) continue;
      if (!['Sales', 'Purchase', 'Credit Note', 'Debit Note'].includes(v.voucherType)) continue;
      for (const l of v.inventoryLines) {
        const rec = map.get(l.stockItemId);
        if (!rec) continue;
        rec.txnCount += 1;
        const val = l.taxablePaise || Math.round(l.quantity * l.ratePaise);
        if (v.voucherType === 'Purchase') {
          rec.inQty += l.quantity;
          rec.inVal += val;
        } else if (v.voucherType === 'Sales') {
          rec.outQty += l.quantity;
          rec.outVal += val;
        } else if (v.voucherType === 'Credit Note') {
          rec.outQty = Math.max(0, rec.outQty - l.quantity);
          rec.outVal = Math.max(0, rec.outVal - val);
        } else if (v.voucherType === 'Debit Note') {
          rec.inQty = Math.max(0, rec.inQty - l.quantity);
          rec.inVal = Math.max(0, rec.inVal - val);
        }
      }
    }

    const q = search.trim().toLowerCase();
    const list = Array.from(map.values())
      .map((r) => {
        const item = dataset.stockItems.find((i) => i.id === r.id);
        const effInRate = r.inQty > 0 ? Math.round(r.inVal / r.inQty) : item?.purchaseRatePaise || item?.openingRatePaise || 0;
        const effOutRate = r.outQty > 0 ? Math.round(r.outVal / r.outQty) : 0;
        const estCost = Math.round(r.outQty * effInRate);
        const marginPaise = r.outQty > 0 ? r.outVal - estCost : 0;
        const speed =
          r.outQty === 0
            ? 'Non-Moving'
            : r.txnCount >= 5 || r.outQty >= 20
              ? 'Fast Moving'
              : r.outQty >= 5
                ? 'Moderate'
                : 'Slow Moving';
        return { ...r, effInRate, effOutRate, marginPaise, speed };
      })
      .filter((r) => {
        if (!q) return true;
        return r.name.toLowerCase().includes(q) || r.group.toLowerCase().includes(q);
      });

    list.sort((a, b) => {
      if (moveSort === 'name') return a.name.localeCompare(b.name);
      if (moveSort === 'outQty') return b.outQty - a.outQty;
      if (moveSort === 'margin') return b.marginPaise - a.marginPaise;
      return b.outVal - a.outVal;
    });
    return list;
  }, [dataset.stockItems, activeVouchers, pFrom, search, moveSort]);

  const partyMovementRows = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        partyName: string;
        vchType: 'Sales' | 'Purchase';
        bills: number;
        totalQty: number;
        totalVal: number;
        itemMap: Map<string, number>;
      }
    >();

    for (const v of activeVouchers) {
      if (v.date < pFrom || !v.inventoryLines?.length) continue;
      if (v.voucherType !== 'Sales' && v.voucherType !== 'Purchase') continue;
      const party = v.partyLedgerName || v.entries[0]?.ledgerName || 'Cash / Counter';
      const key = `${v.voucherType}__${party}`;
      const existing = map.get(key) || {
        key,
        partyName: party,
        vchType: v.voucherType,
        bills: 0,
        totalQty: 0,
        totalVal: 0,
        itemMap: new Map<string, number>(),
      };
      existing.bills += 1;
      for (const l of v.inventoryLines) {
        existing.totalQty += l.quantity;
        existing.totalVal += l.taxablePaise || Math.round(l.quantity * l.ratePaise);
        existing.itemMap.set(
          l.stockItemName,
          (existing.itemMap.get(l.stockItemName) || 0) + l.quantity
        );
      }
      map.set(key, existing);
    }

    const q = search.trim().toLowerCase();
    return Array.from(map.values())
      .map((r) => {
        const topItem = Array.from(r.itemMap.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || '—';
        return {
          ...r,
          avgRate: r.totalQty > 0 ? Math.round(r.totalVal / r.totalQty) : 0,
          topItem,
        };
      })
      .filter((r) => {
        if (!q) return true;
        return r.partyName.toLowerCase().includes(q) || r.topItem.toLowerCase().includes(q);
      })
      .sort((a, b) => b.totalVal - a.totalVal);
  }, [activeVouchers, pFrom, search]);

  // 3. PENDING SALES & PURCHASE ORDERS OUTSTANDINGS
  const orderRows = useMemo(() => {
    const orders = activeVouchers.filter(
      (v) => v.voucherType === 'Sales Order' || v.voucherType === 'Purchase Order'
    );
    const salesFulfill = activeVouchers.filter(
      (v) => v.voucherType === 'Sales' || v.voucherType === 'Delivery Note'
    );
    const purchaseFulfill = activeVouchers.filter(
      (v) => v.voucherType === 'Purchase' || v.voucherType === 'Receipt Note'
    );

    const rows: Array<{
      voucher: Voucher;
      type: 'SO' | 'PO';
      orderNo: string;
      date: string;
      party: string;
      itemName: string;
      unit: string;
      orderedQty: number;
      fulfilledQty: number;
      pendingQty: number;
      pendingValPaise: number;
      matchMode: 'Ref Match' | 'Party FIFO' | 'Unfulfilled';
      status: 'Pending' | 'Partial' | 'Completed';
    }> = [];

    for (const ord of orders) {
      const isSO = ord.voucherType === 'Sales Order';
      const fulfillPool = isSO ? salesFulfill : purchaseFulfill;
      const refs = new Set(
        [ord.voucherNo, ord.referenceNo].filter(Boolean).map((s) => s!.trim().toLowerCase())
      );

      for (const l of ord.inventoryLines || []) {
        let fulfilled = 0;
        let matchMode: 'Ref Match' | 'Party FIFO' | 'Unfulfilled' = 'Unfulfilled';

        // Prefer explicit orderReference match
        const refMatched = fulfillPool.filter(
          (fv) =>
            fv.date >= ord.date &&
            fv.orderReference &&
            refs.has(fv.orderReference.trim().toLowerCase())
        );
        if (refMatched.length > 0) {
          for (const fv of refMatched) {
            for (const fl of fv.inventoryLines || []) {
              if (fl.stockItemId === l.stockItemId) fulfilled += fl.quantity;
            }
          }
          matchMode = 'Ref Match';
        } else if (ord.partyLedgerId) {
          // Fallback: match same party + item after order date
          for (const fv of fulfillPool) {
            if (fv.date < ord.date || fv.partyLedgerId !== ord.partyLedgerId) continue;
            for (const fl of fv.inventoryLines || []) {
              if (fl.stockItemId === l.stockItemId) fulfilled += fl.quantity;
            }
          }
          if (fulfilled > 0) matchMode = 'Party FIFO';
        }

        const clampedFulfilled = Math.min(l.quantity, fulfilled);
        const pendingQty = Math.max(0, l.quantity - clampedFulfilled);
        const status: 'Pending' | 'Partial' | 'Completed' =
          pendingQty <= 0 ? 'Completed' : clampedFulfilled > 0 ? 'Partial' : 'Pending';

        rows.push({
          voucher: ord,
          type: isSO ? 'SO' : 'PO',
          orderNo: ord.voucherNo,
          date: ord.date,
          party: ord.partyLedgerName || ord.entries[0]?.ledgerName || '—',
          itemName: l.stockItemName,
          unit: l.unitSymbol || 'pcs',
          orderedQty: l.quantity,
          fulfilledQty: clampedFulfilled,
          pendingQty,
          pendingValPaise: Math.round(pendingQty * (l.ratePaise || 0)),
          matchMode,
          status,
        });
      }
    }

    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (orderTypeFilter !== 'all' && r.type !== orderTypeFilter) return false;
      if (orderStatusFilter === 'pending' && r.status === 'Completed') return false;
      if (orderStatusFilter === 'completed' && r.status !== 'Completed') return false;
      if (!q) return true;
      return (
        r.orderNo.toLowerCase().includes(q) ||
        r.party.toLowerCase().includes(q) ||
        r.itemName.toLowerCase().includes(q)
      );
    });
  }, [activeVouchers, orderTypeFilter, orderStatusFilter, search]);

  const soPendingVal = orderRows
    .filter((r) => r.type === 'SO')
    .reduce((s, r) => s + r.pendingValPaise, 0);
  const poPendingVal = orderRows
    .filter((r) => r.type === 'PO')
    .reduce((s, r) => s + r.pendingValPaise, 0);

  // 4. JOB COSTING / BATCH-WISE GODOWN TRANSFER SUMMARY
  const transferRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list: Array<{
      voucher: Voucher;
      date: string;
      voucherType: string;
      voucherNo: string;
      itemName: string;
      batchNo: string;
      fromGodown: string;
      toGodown: string;
      qty: number;
      unit: string;
      outValPaise: number;
      inValPaise: number;
      variancePaise: number;
    }> = [];

    for (const v of activeVouchers) {
      if (v.date < pFrom || !v.inventoryLines?.length) continue;
      if (!['Stock Journal', 'Material Out', 'Material In', 'Rejections In', 'Rejections Out'].includes(v.voucherType)) continue;

      const outs = v.inventoryLines.filter((l) => l.direction === 'out');
      const ins = v.inventoryLines.filter((l) => l.direction === 'in');

      if (outs.length > 0 && ins.length > 0) {
        const count = Math.max(outs.length, ins.length);
        for (let i = 0; i < count; i++) {
          const outL = outs[i] || outs[0];
          const inL = ins[i] || ins[0];
          const outVal = outL ? Math.round(outL.quantity * outL.ratePaise) : 0;
          const inVal = inL ? Math.round(inL.quantity * inL.ratePaise) : 0;
          const row = {
            voucher: v,
            date: v.date,
            voucherType: v.voucherType,
            voucherNo: v.voucherNo,
            itemName: inL?.stockItemName || outL?.stockItemName || '—',
            batchNo: inL?.batchNo || outL?.batchNo || '—',
            fromGodown: outL?.godownName || 'Source',
            toGodown: inL?.godownName || 'Destination',
            qty: inL?.quantity || outL?.quantity || 0,
            unit: inL?.unitSymbol || outL?.unitSymbol || 'pcs',
            outValPaise: outVal,
            inValPaise: inVal,
            variancePaise: inVal - outVal,
          };
          if (
            !q ||
            row.itemName.toLowerCase().includes(q) ||
            row.batchNo.toLowerCase().includes(q) ||
            row.fromGodown.toLowerCase().includes(q) ||
            row.toGodown.toLowerCase().includes(q) ||
            row.voucherNo.toLowerCase().includes(q)
          ) {
            list.push(row);
          }
        }
      } else {
        for (const l of v.inventoryLines) {
          const val = Math.round(l.quantity * l.ratePaise);
          const isOut = l.direction === 'out' || v.voucherType === 'Material Out' || v.voucherType === 'Rejections Out';
          const row = {
            voucher: v,
            date: v.date,
            voucherType: v.voucherType,
            voucherNo: v.voucherNo,
            itemName: l.stockItemName,
            batchNo: l.batchNo || '—',
            fromGodown: isOut ? l.godownName || 'Main Location' : v.partyLedgerName || 'Job Worker',
            toGodown: isOut ? v.partyLedgerName || 'Job Worker' : l.godownName || 'Main Location',
            qty: l.quantity,
            unit: l.unitSymbol || 'pcs',
            outValPaise: isOut ? val : 0,
            inValPaise: isOut ? 0 : val,
            variancePaise: 0,
          };
          if (
            !q ||
            row.itemName.toLowerCase().includes(q) ||
            row.batchNo.toLowerCase().includes(q) ||
            row.fromGodown.toLowerCase().includes(q) ||
            row.toGodown.toLowerCase().includes(q) ||
            row.voucherNo.toLowerCase().includes(q)
          ) {
            list.push(row);
          }
        }
      }
    }

    return list.sort((a, b) => b.date.localeCompare(a.date));
  }, [activeVouchers, pFrom, search]);

  const handleExport = () => {
    if (tab === 'ageing') {
      exportRowsToExcel(
        ageingRows.map((r) => ({
          Item: r.item.name,
          Group: r.item.stockGroupName || '',
          Unit: r.item.unitSymbol,
          TotalQty: r.totalQty,
          TotalValue: r.totalVal / 100,
          '0-30d_Value': r.b0Val / 100,
          '31-60d_Value': r.b31Val / 100,
          '61-90d_Value': r.b61Val / 100,
          '90+d_Dead_Value': r.b90Val / 100,
          '90+d_Qty': r.b90Qty,
        })),
        'StockAgeing',
        `${company.name}_Stock_Ageing`
      );
    } else if (tab === 'movement') {
      if (moveView === 'item') {
        exportRowsToExcel(
          itemMovementRows.map((r) => ({
            Item: r.name,
            Group: r.group,
            Speed: r.speed,
            InQty: r.inQty,
            EffInRate: r.effInRate / 100,
            OutQty: r.outQty,
            EffOutRate: r.effOutRate / 100,
            OutValue: r.outVal / 100,
            EstMargin: r.marginPaise / 100,
          })),
          'ItemMovement',
          `${company.name}_Item_Movement`
        );
      } else {
        exportRowsToExcel(
          partyMovementRows.map((r) => ({
            Type: r.vchType,
            Party: r.partyName,
            Bills: r.bills,
            TotalQty: r.totalQty,
            TotalValue: r.totalVal / 100,
            AvgRate: r.avgRate / 100,
            TopItem: r.topItem,
          })),
          'PartyMovement',
          `${company.name}_Party_Movement`
        );
      }
    } else if (tab === 'orders') {
      exportRowsToExcel(
        orderRows.map((r) => ({
          Type: r.type,
          OrderNo: r.orderNo,
          Date: formatDateDisplay(r.date),
          Party: r.party,
          Item: r.itemName,
          Ordered: r.orderedQty,
          Fulfilled: r.fulfilledQty,
          Pending: r.pendingQty,
          PendingValue: r.pendingValPaise / 100,
          Status: r.status,
          MatchMode: r.matchMode,
        })),
        'PendingOrders',
        `${company.name}_Pending_Orders`
      );
    } else {
      exportRowsToExcel(
        transferRows.map((r) => ({
          Date: formatDateDisplay(r.date),
          Voucher: `${r.voucherType} #${r.voucherNo}`,
          Item: r.itemName,
          Batch: r.batchNo,
          FromGodown: r.fromGodown,
          ToGodown: r.toGodown,
          Qty: r.qty,
          OutValue: r.outValPaise / 100,
          InValue: r.inValPaise / 100,
          JobCostVariance: r.variancePaise / 100,
        })),
        'GodownTransfers',
        `${company.name}_Batch_Godown_Transfers`
      );
    }
  };

  const tabBtn = (id: AdvInvTab, label: string, icon: React.ReactNode) => (
    <button
      key={id}
      type="button"
      onClick={() => setTab(id)}
      className={`px-3 py-2 text-[12.5px] font-semibold inline-flex items-center gap-1.5 border-b-2 cursor-pointer whitespace-nowrap transition-colors ${
        tab === id
          ? 'border-[var(--sa-navy)] text-[var(--sa-navy)] dark:border-[var(--sa-accent)] dark:text-[var(--sa-accent-text)] bg-[var(--sa-surface)]'
          : 'border-transparent text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
      }`}
    >
      {icon}
      <span>{label}</span>
    </button>
  );

  return (
    <div className="h-full w-full flex flex-col bg-[var(--sa-bg)] overflow-hidden">
      {/* Header */}
      <div className="px-4 py-2.5 bg-[var(--sa-surface)] border-b border-[var(--sa-border-strong)] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button type="button" onClick={onBack} className="sa-btn px-2 py-1">
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
          <div className="min-w-0">
            <h1 className="font-display text-[15px] font-bold text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)] truncate">
              Advanced Inventory &amp; Order Management
            </h1>
            <p className="text-[11px] text-[var(--sa-muted)] truncate">
              {company.name} · {formatDateDisplay(pFrom)} – {formatDateDisplay(asOf)}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--sa-muted)] absolute left-2 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search item, party, batch, godown..."
              className="sa-input pl-7 text-[12px] w-56"
            />
          </div>
          <button type="button" onClick={handleExport} className="sa-btn inline-flex items-center gap-1.5 text-[12px]">
            <Download className="w-3.5 h-3.5" />
            Excel
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="px-3 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] flex items-center gap-1 overflow-x-auto shrink-0">
        {tabBtn('ageing', 'Stock Ageing Analysis', <Clock className="w-3.5 h-3.5" />)}
        {tabBtn('movement', 'Movement Analysis', <TrendingUp className="w-3.5 h-3.5" />)}
        {tabBtn('orders', 'Pending Orders (SO/PO)', <PackageCheck className="w-3.5 h-3.5" />)}
        {tabBtn('transfers', 'Job Costing & Godown Transfers', <ArrowRightLeft className="w-3.5 h-3.5" />)}
      </div>

      {/* Content */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-3.5">
        {tab === 'ageing' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5">
              <div className="sa-card p-3 border-l-[3px] border-l-[var(--sa-navy)]">
                <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">Total Stock Value</div>
                <div className="text-[18px] font-mono font-bold mt-0.5">{fmt(ageingTotals.total)}</div>
              </div>
              <div className="sa-card p-3 border-l-[3px] border-l-emerald-600">
                <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">Fresh (0–30 Days)</div>
                <div className="text-[18px] font-mono font-bold text-emerald-700 dark:text-emerald-300 mt-0.5">{fmt(ageingTotals.b0)}</div>
              </div>
              <div className="sa-card p-3 border-l-[3px] border-l-amber-600">
                <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">Ageing (31–90 Days)</div>
                <div className="text-[18px] font-mono font-bold text-amber-700 dark:text-amber-300 mt-0.5">{fmt(ageingTotals.b31 + ageingTotals.b61)}</div>
              </div>
              <div className="sa-card p-3 border-l-[3px] border-l-red-600">
                <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">Dead / Slow (90+ Days)</div>
                <div className="text-[18px] font-mono font-bold text-red-700 dark:text-red-300 mt-0.5">{fmt(ageingTotals.b90)}</div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] text-[var(--sa-muted)]">
                FIFO layer-based ageing as of {formatDateDisplay(asOf)}
              </span>
              <div className="inline-flex border border-[var(--sa-border-strong)] rounded-[2px] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setAgeingMode('value')}
                  className={`px-2.5 py-1 text-[11.5px] font-semibold cursor-pointer ${
                    ageingMode === 'value' ? 'bg-[var(--sa-navy)] text-white' : 'bg-[var(--sa-surface)]'
                  }`}
                >
                  Value ({sym})
                </button>
                <button
                  type="button"
                  onClick={() => setAgeingMode('qty')}
                  className={`px-2.5 py-1 text-[11.5px] font-semibold cursor-pointer ${
                    ageingMode === 'qty' ? 'bg-[var(--sa-navy)] text-white' : 'bg-[var(--sa-surface)]'
                  }`}
                >
                  Quantity
                </button>
              </div>
            </div>

            <section className="sa-card overflow-hidden">
              {ageingRows.length === 0 ? (
                <div className="p-8 text-center text-[13px] text-[var(--sa-muted)]">
                  <Boxes className="w-7 h-7 mx-auto opacity-40 mb-1.5" />
                  No closing stock layers found to age.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[12.5px] border-collapse">
                    <thead className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] text-[11px] uppercase text-[var(--sa-muted)]">
                      <tr>
                        <th className="px-3 py-2 text-left">Stock Item</th>
                        <th className="px-3 py-2 text-right">0–30d</th>
                        <th className="px-3 py-2 text-right">31–60d</th>
                        <th className="px-3 py-2 text-right">61–90d</th>
                        <th className="px-3 py-2 text-right text-red-700 dark:text-red-300">90+d (Dead)</th>
                        <th className="px-3 py-2 text-right">Total</th>
                        <th className="px-3 py-2 text-center">Dead %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--sa-border)]">
                      {ageingRows.map((r) => (
                        <tr key={r.item.id} className="hover:bg-[var(--sa-surface-alt)]/60">
                          <td className="px-3 py-2">
                            <div className="font-semibold">{r.item.name}</div>
                            <div className="text-[11px] text-[var(--sa-muted)]">
                              {r.item.stockGroupName || 'Primary'} · {r.item.unitSymbol}
                            </div>
                          </td>
                          <td className="px-3 py-2 text-right font-mono">
                            {ageingMode === 'value' ? fmt(r.b0Val) : r.b0Qty}
                          </td>
                          <td className="px-3 py-2 text-right font-mono">
                            {ageingMode === 'value' ? fmt(r.b31Val) : r.b31Qty}
                          </td>
                          <td className="px-3 py-2 text-right font-mono">
                            {ageingMode === 'value' ? fmt(r.b61Val) : r.b61Qty}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-bold text-red-700 dark:text-red-300">
                            {ageingMode === 'value' ? fmt(r.b90Val) : r.b90Qty}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-bold">
                            {ageingMode === 'value' ? fmt(r.totalVal) : `${r.totalQty} ${r.item.unitSymbol}`}
                          </td>
                          <td className="px-3 py-2 text-center font-mono text-[11.5px]">
                            <span className={r.deadRatio >= 50 ? 'text-red-700 dark:text-red-300 font-bold' : 'text-[var(--sa-muted)]'}>
                              {r.deadRatio}%
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}

        {tab === 'movement' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setMoveView('item')}
                  className={`px-2.5 py-1 text-[12px] font-semibold rounded-[2px] border cursor-pointer ${
                    moveView === 'item'
                      ? 'bg-[var(--sa-navy)] text-white border-[var(--sa-navy)]'
                      : 'bg-[var(--sa-surface)] border-[var(--sa-border-strong)]'
                  }`}
                >
                  Item-wise Velocity
                </button>
                <button
                  type="button"
                  onClick={() => setMoveView('party')}
                  className={`px-2.5 py-1 text-[12px] font-semibold rounded-[2px] border cursor-pointer ${
                    moveView === 'party'
                      ? 'bg-[var(--sa-navy)] text-white border-[var(--sa-navy)]'
                      : 'bg-[var(--sa-surface)] border-[var(--sa-border-strong)]'
                  }`}
                >
                  Party-wise Movement
                </button>
              </div>
              {moveView === 'item' && (
                <select
                  value={moveSort}
                  onChange={(e) => setMoveSort(e.target.value as typeof moveSort)}
                  className="sa-input text-[12px] py-1"
                >
                  <option value="outVal">Sort by Outward Value</option>
                  <option value="outQty">Sort by Outward Qty</option>
                  <option value="margin">Sort by Gross Margin</option>
                  <option value="name">Sort by Item Name</option>
                </select>
              )}
            </div>

            <section className="sa-card overflow-hidden">
              {moveView === 'item' ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-[12.5px] border-collapse">
                    <thead className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] text-[11px] uppercase text-[var(--sa-muted)]">
                      <tr>
                        <th className="px-3 py-2 text-left">Item</th>
                        <th className="px-3 py-2 text-center">Speed</th>
                        <th className="px-3 py-2 text-right">In Qty</th>
                        <th className="px-3 py-2 text-right">Eff. Buy Rate</th>
                        <th className="px-3 py-2 text-right">Out Qty</th>
                        <th className="px-3 py-2 text-right">Eff. Sell Rate</th>
                        <th className="px-3 py-2 text-right">Out Value</th>
                        <th className="px-3 py-2 text-right">Est. Margin</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--sa-border)]">
                      {itemMovementRows.map((r) => (
                        <tr key={r.id} className="hover:bg-[var(--sa-surface-alt)]/60">
                          <td className="px-3 py-2">
                            <div className="font-semibold">{r.name}</div>
                            <div className="text-[11px] text-[var(--sa-muted)]">{r.group} · {r.unit}</div>
                          </td>
                          <td className="px-3 py-2 text-center">
                            <span
                              className={`inline-block px-1.5 py-0.5 text-[10.5px] font-semibold rounded-[2px] border ${
                                r.speed === 'Fast Moving'
                                  ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                  : r.speed === 'Moderate'
                                    ? 'bg-sky-50 dark:bg-sky-950/30 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800'
                                    : r.speed === 'Slow Moving'
                                      ? 'bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                                      : 'bg-slate-100 dark:bg-slate-800 text-[var(--sa-muted)] border-[var(--sa-border)]'
                              }`}
                            >
                              {r.speed}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right font-mono">{r.inQty}</td>
                          <td className="px-3 py-2 text-right font-mono text-[var(--sa-muted)]">{fmt(r.effInRate)}</td>
                          <td className="px-3 py-2 text-right font-mono font-bold">{r.outQty}</td>
                          <td className="px-3 py-2 text-right font-mono">{fmt(r.effOutRate)}</td>
                          <td className="px-3 py-2 text-right font-mono font-bold">{fmt(r.outVal)}</td>
                          <td className={`px-3 py-2 text-right font-mono font-bold ${r.marginPaise < 0 ? 'text-red-700 dark:text-red-300' : 'text-emerald-700 dark:text-emerald-300'}`}>
                            {fmt(r.marginPaise)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : partyMovementRows.length === 0 ? (
                <div className="p-8 text-center text-[13px] text-[var(--sa-muted)]">
                  No party-wise item movement found in this period.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[12.5px] border-collapse">
                    <thead className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] text-[11px] uppercase text-[var(--sa-muted)]">
                      <tr>
                        <th className="px-3 py-2 text-left">Type</th>
                        <th className="px-3 py-2 text-left">Party</th>
                        <th className="px-3 py-2 text-left">Top Item</th>
                        <th className="px-3 py-2 text-right">Bills</th>
                        <th className="px-3 py-2 text-right">Total Qty</th>
                        <th className="px-3 py-2 text-right">Avg Rate</th>
                        <th className="px-3 py-2 text-right">Total Value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--sa-border)]">
                      {partyMovementRows.map((r) => (
                        <tr key={r.key} className="hover:bg-[var(--sa-surface-alt)]/60">
                          <td className="px-3 py-2 font-mono text-[11px] font-semibold">{r.vchType}</td>
                          <td className="px-3 py-2 font-semibold">{r.partyName}</td>
                          <td className="px-3 py-2 text-[var(--sa-muted)]">{r.topItem}</td>
                          <td className="px-3 py-2 text-right font-mono">{r.bills}</td>
                          <td className="px-3 py-2 text-right font-mono">{r.totalQty}</td>
                          <td className="px-3 py-2 text-right font-mono">{fmt(r.avgRate)}</td>
                          <td className="px-3 py-2 text-right font-mono font-bold">{fmt(r.totalVal)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}

        {tab === 'orders' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="sa-card p-3 border-l-[3px] border-l-emerald-600">
                <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">Pending Sales Orders Value</div>
                <div className="text-[18px] font-mono font-bold text-emerald-700 dark:text-emerald-300 mt-0.5">{fmt(soPendingVal)}</div>
              </div>
              <div className="sa-card p-3 border-l-[3px] border-l-sky-600">
                <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">Pending Purchase Orders Value</div>
                <div className="text-[18px] font-mono font-bold text-sky-700 dark:text-sky-300 mt-0.5">{fmt(poPendingVal)}</div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {(['all', 'SO', 'PO'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setOrderTypeFilter(t)}
                    className={`px-2.5 py-1 text-[12px] font-semibold rounded-[2px] border cursor-pointer ${
                      orderTypeFilter === t
                        ? 'bg-[var(--sa-navy)] text-white border-[var(--sa-navy)]'
                        : 'bg-[var(--sa-surface)] border-[var(--sa-border-strong)]'
                    }`}
                  >
                    {t === 'all' ? 'All Orders' : t === 'SO' ? 'Sales Orders' : 'Purchase Orders'}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                {(['pending', 'all', 'completed'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setOrderStatusFilter(s)}
                    className={`px-2.5 py-1 text-[11.5px] font-semibold rounded-[2px] border cursor-pointer capitalize ${
                      orderStatusFilter === s
                        ? 'bg-[var(--sa-accent)] text-white border-[var(--sa-accent)]'
                        : 'bg-[var(--sa-surface)] border-[var(--sa-border-strong)]'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>

            <section className="sa-card overflow-hidden">
              {orderRows.length === 0 ? (
                <div className="p-8 text-center text-[13px] text-[var(--sa-muted)]">
                  No matching Sales Orders or Purchase Orders found. Create Sales Order / Purchase Order vouchers to track fulfillment here.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[12.5px] border-collapse">
                    <thead className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] text-[11px] uppercase text-[var(--sa-muted)]">
                      <tr>
                        <th className="px-3 py-2 text-left">Order</th>
                        <th className="px-3 py-2 text-left">Party / Item</th>
                        <th className="px-3 py-2 text-right">Ordered</th>
                        <th className="px-3 py-2 text-right">Fulfilled</th>
                        <th className="px-3 py-2 text-right">Pending</th>
                        <th className="px-3 py-2 text-right">Pending Val</th>
                        <th className="px-3 py-2 text-center">Status</th>
                        <th className="px-3 py-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--sa-border)]">
                      {orderRows.map((r, i) => (
                        <tr key={`${r.voucher.id}_${i}`} className="hover:bg-[var(--sa-surface-alt)]/60">
                          <td className="px-3 py-2">
                            <div className="font-mono font-semibold">{r.type} #{r.orderNo}</div>
                            <div className="text-[11px] font-mono text-[var(--sa-muted)]">{formatDateDisplay(r.date)}</div>
                          </td>
                          <td className="px-3 py-2">
                            <div className="font-semibold">{r.party}</div>
                            <div className="text-[11px] text-[var(--sa-muted)]">{r.itemName} · {r.matchMode}</div>
                          </td>
                          <td className="px-3 py-2 text-right font-mono">{r.orderedQty} {r.unit}</td>
                          <td className="px-3 py-2 text-right font-mono text-emerald-700 dark:text-emerald-300">{r.fulfilledQty}</td>
                          <td className="px-3 py-2 text-right font-mono font-bold text-amber-800 dark:text-amber-300">{r.pendingQty}</td>
                          <td className="px-3 py-2 text-right font-mono font-bold">{fmt(r.pendingValPaise)}</td>
                          <td className="px-3 py-2 text-center">
                            <span
                              className={`inline-block px-1.5 py-0.5 text-[10.5px] font-semibold rounded-[2px] border ${
                                r.status === 'Completed'
                                  ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                  : r.status === 'Partial'
                                    ? 'bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                                    : 'bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800'
                              }`}
                            >
                              {r.status}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right">
                            <button
                              type="button"
                              onClick={() => onOpenVoucher(r.voucher)}
                              className="sa-btn text-[11px] py-0.5 px-2"
                            >
                              Open
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}

        {tab === 'transfers' && (
          <div className="space-y-3">
            <div className="text-[12px] text-[var(--sa-muted)]">
              Tracks all <strong>Stock Journal</strong>, <strong>Material Out</strong>, and <strong>Material In</strong> movements across godowns and batches, including manufacturing / job-costing value variance.
            </div>
            <section className="sa-card overflow-hidden">
              {transferRows.length === 0 ? (
                <div className="p-8 text-center text-[13px] text-[var(--sa-muted)]">
                  No Godown Transfers, Stock Journals, or Job-Work Material entries found in this period.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[12.5px] border-collapse">
                    <thead className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] text-[11px] uppercase text-[var(--sa-muted)]">
                      <tr>
                        <th className="px-3 py-2 text-left">Date / Vch</th>
                        <th className="px-3 py-2 text-left">Item / Batch</th>
                        <th className="px-3 py-2 text-left">Godown Movement</th>
                        <th className="px-3 py-2 text-right">Qty</th>
                        <th className="px-3 py-2 text-right">Source Val</th>
                        <th className="px-3 py-2 text-right">Dest Val</th>
                        <th className="px-3 py-2 text-right">Job Variance</th>
                        <th className="px-3 py-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--sa-border)]">
                      {transferRows.map((r, i) => (
                        <tr key={`${r.voucher.id}_${i}`} className="hover:bg-[var(--sa-surface-alt)]/60">
                          <td className="px-3 py-2">
                            <div className="font-mono font-semibold">{r.voucherType} #{r.voucherNo}</div>
                            <div className="text-[11px] font-mono text-[var(--sa-muted)]">{formatDateDisplay(r.date)}</div>
                          </td>
                          <td className="px-3 py-2">
                            <div className="font-semibold">{r.itemName}</div>
                            <div className="text-[11px] font-mono text-[var(--sa-muted)]">Batch: {r.batchNo}</div>
                          </td>
                          <td className="px-3 py-2">
                            <span className="inline-flex items-center gap-1.5 text-[12px]">
                              <span className="font-medium">{r.fromGodown}</span>
                              <ArrowRight className="w-3.5 h-3.5 text-[var(--sa-muted)]" />
                              <span className="font-semibold text-[var(--sa-navy)] dark:text-[var(--sa-primary)]">{r.toGodown}</span>
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right font-mono">{r.qty} {r.unit}</td>
                          <td className="px-3 py-2 text-right font-mono">{fmt(r.outValPaise)}</td>
                          <td className="px-3 py-2 text-right font-mono">{fmt(r.inValPaise)}</td>
                          <td className={`px-3 py-2 text-right font-mono font-bold ${r.variancePaise !== 0 ? 'text-amber-700 dark:text-amber-300' : 'text-[var(--sa-muted)]'}`}>
                            {fmt(r.variancePaise)}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <button
                              type="button"
                              onClick={() => onOpenVoucher(r.voucher)}
                              className="sa-btn text-[11px] py-0.5 px-2"
                            >
                              Open
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
