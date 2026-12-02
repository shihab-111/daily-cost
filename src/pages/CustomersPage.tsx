import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  CalendarCheck,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  FileText,
  Maximize2,
  Minimize2,
  PhoneMissed,
  Plus,
  Search,
  Trash2,
  Truck,
  Users,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { useLanguage } from '../context/LanguageContext';
import { useMode } from '../context/ModeContext';
import { useCustomers, usePathaoParcels, useSettings } from '../hooks/useBusinessData';
import { dbService } from '../lib/api/db';
import {
  exportCustomersOrdersCsv,
  formatMoney,
  getCustomerOrderSummary,
  getTodayDhakaDate,
  resolveCustomerPayment,
} from '../lib/utils';
import { Customer, CustomerOrderStatus, PathaoParcel } from '../types';
import { DashboardShell } from '../components/layout/DashboardShell';
import { CustomerModal } from '../components/customers/CustomerModal';
import { PathaoDispatchModal } from '../components/pathao/PathaoDispatchModal';
import { Button, Card } from '../components/ui';

function getOrderStatusSelectStyle(status: CustomerOrderStatus): string {
  switch (status) {
    case 'booked':
      return 'border-sky-300 dark:border-sky-500/60 bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300';
    case 'received':
      return 'border-emerald-300 dark:border-[#22c55e]/50 bg-emerald-50 dark:bg-[#22c55e]/10 text-emerald-700 dark:text-[#4ade80]';
    case 'due':
      return 'border-amber-300 dark:border-amber-500/60 bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300';
    case 'rejected':
      return 'border-red-300 dark:border-red-500/50 bg-red-50 dark:bg-red-500/10 text-red-700 dark:text-red-400';
    case 'no_call':
      return 'border-orange-300 dark:border-orange-500/50 bg-orange-50 dark:bg-orange-500/10 text-orange-700 dark:text-orange-300';
    default:
      return 'border-zinc-300 dark:border-[#27272a] bg-zinc-50 dark:bg-[#09090b] text-zinc-700 dark:text-zinc-300';
  }
}

export const CustomersPage: React.FC = () => {
  const { user } = useAuth();
  const { t } = useLanguage();
  const { activeBusiness, matchesBusiness } = useMode();
  const { customers, loading } = useCustomers(user, Boolean(user));
  const { parcels } = usePathaoParcels(user, Boolean(user));
  const { settings } = useSettings(user, Boolean(user));
  const navigate = useNavigate();

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | CustomerOrderStatus>('all');
  const [updatingStatusId, setUpdatingStatusId] = useState<string | null>(null);
  const [updatingPaymentId, setUpdatingPaymentId] = useState<string | null>(null);
  const [payDueId, setPayDueId] = useState<string | null>(null);
  const [payDueInput, setPayDueInput] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [pathaoModalOpen, setPathaoModalOpen] = useState(false);
  const [pathaoCustomer, setPathaoCustomer] = useState<Customer | null>(null);
  const [pathaoNotice, setPathaoNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isPcFullScreen, setIsPcFullScreen] = useState(true);

  const businessName = activeBusiness?.name || settings?.businessName || 'EkTally';

  const { businessCustomers, serialById, nextSerialNumber } = useMemo(() => {
    const matching = customers.filter((c) => matchesBusiness(c.businessId));
    const usedSerials = new Set<number>();
    for (const c of matching) {
      if (c.serialNumber && Number.isInteger(c.serialNumber) && c.serialNumber > 0) {
        usedSerials.add(c.serialNumber);
      }
    }

    const withoutSerial = matching
      .filter((c) => !(c.serialNumber && Number.isInteger(c.serialNumber) && c.serialNumber > 0))
      .sort((a, b) => {
        const ta = a.createdAt?.toMillis?.() ?? 0;
        const tb = b.createdAt?.toMillis?.() ?? 0;
        if (ta !== tb) return ta - tb;
        return a.id.localeCompare(b.id);
      });

    const map: Record<string, number> = {};
    for (const c of matching) {
      if (c.serialNumber && Number.isInteger(c.serialNumber) && c.serialNumber > 0) {
        map[c.id] = c.serialNumber;
      }
    }

    let cursor = 1;
    for (const c of withoutSerial) {
      while (usedSerials.has(cursor)) cursor += 1;
      map[c.id] = cursor;
      usedSerials.add(cursor);
      cursor += 1;
    }

    const ordered = [...matching].sort((a, b) => {
      const sa = map[a.id] ?? 0;
      const sb = map[b.id] ?? 0;
      if (sa !== sb) return sa - sb;
      const da = a.orderDate || a.lastOrderDate || '';
      const db = b.orderDate || b.lastOrderDate || '';
      if (da !== db) return da.localeCompare(db);
      return a.name.localeCompare(b.name);
    });

    const maxSerial = ordered.reduce((max, c) => Math.max(max, map[c.id] ?? 0), 0);
    return {
      businessCustomers: ordered,
      serialById: map,
      nextSerialNumber: maxSerial + 1,
    };
  }, [customers, matchesBusiness]);

  const latestParcelByCustomer = useMemo(() => {
    const map: Record<string, PathaoParcel> = {};
    for (const p of parcels) {
      if (!p.customerId || !matchesBusiness(p.businessId)) continue;
      if (!map[p.customerId]) {
        map[p.customerId] = p;
      }
    }
    return map;
  }, [parcels, matchesBusiness]);

  const statusCounts = useMemo(() => {
    const counts = {
      all: businessCustomers.length,
      booked: 0,
      received: 0,
      due: 0,
      rejected: 0,
      no_call: 0,
      pending: 0,
    };
    for (const c of businessCustomers) {
      const s = c.orderStatus || 'pending';
      if (s === 'booked') counts.booked += 1;
      else if (s === 'received') counts.received += 1;
      else if (s === 'due') counts.due += 1;
      else if (s === 'rejected') counts.rejected += 1;
      else if (s === 'no_call') counts.no_call += 1;
      else counts.pending += 1;
    }
    return counts;
  }, [businessCustomers]);

  const filteredCustomers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const qSerialClean = q.replace(/^#/, '');
    const isNumericSerialQuery = /^\d+$/.test(qSerialClean);
    return businessCustomers.filter((c) => {
      const currentStatus: CustomerOrderStatus = c.orderStatus || 'pending';
      if (statusFilter !== 'all' && currentStatus !== statusFilter) {
        return false;
      }
      if (!q) return true;
      const serialStr = String(serialById[c.id] ?? '');
      const orderDateStr = (c.orderDate || c.lastOrderDate || '').toLowerCase();
      const bookedDateStr = (c.bookedDate || '').toLowerCase();
      const payment = resolveCustomerPayment(c);
      const summary = getCustomerOrderSummary(c);
      const paymentSearchText = payment.isFullPaid
        ? 'paid full paid'
        : payment.hasDue
        ? payment.paidAmount > 0
          ? 'partial due'
          : 'due'
        : '';
      const matchesSerial = isNumericSerialQuery
        ? serialStr === qSerialClean || serialStr.includes(qSerialClean)
        : `#${serialStr}`.includes(q);
      const matchesItems = summary.items.some(
        (it) =>
          it.productName.toLowerCase().includes(q) ||
          it.productSize.toLowerCase().includes(q) ||
          (it.sku || '').toLowerCase().includes(q)
      );
      return (
        matchesSerial ||
        orderDateStr.includes(q) ||
        bookedDateStr.includes(q) ||
        (currentStatus === 'booked' && 'booked'.includes(q)) ||
        paymentSearchText.includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        (c.numberOption || '').toLowerCase().includes(q) ||
        c.district.toLowerCase().includes(q) ||
        (c.zone || '').toLowerCase().includes(q) ||
        (c.area || '').toLowerCase().includes(q) ||
        c.address.toLowerCase().includes(q) ||
        (c.storeName || '').toLowerCase().includes(q) ||
        (c.merchantOrderId || '').toLowerCase().includes(q) ||
        (c.productName || '').toLowerCase().includes(q) ||
        (c.productSize || '').toLowerCase().includes(q) ||
        matchesItems ||
        (c.orderDetails || '').toLowerCase().includes(q)
      );
    });
  }, [businessCustomers, searchQuery, statusFilter, serialById]);

  const handleQuickStatusChange = async (
    customer: Customer,
    nextStatus: CustomerOrderStatus
  ) => {
    if (!user || (customer.orderStatus || 'pending') === nextStatus) return;
    setActionError(null);
    setUpdatingStatusId(customer.id);
    try {
      await dbService.updateCustomerOrderStatus(
        user,
        customer,
        nextStatus,
        nextStatus === 'booked' ? customer.bookedDate || getTodayDhakaDate() : undefined
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update order status.');
    } finally {
      setUpdatingStatusId((prev) => (prev === customer.id ? null : prev));
    }
  };

  const handleQuickBookedDateChange = async (customer: Customer, nextDate: string) => {
    if (!user || !nextDate || customer.bookedDate === nextDate) return;
    setActionError(null);
    setUpdatingStatusId(customer.id);
    try {
      await dbService.updateCustomerBookedDate(user, customer, nextDate);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update booked date.');
    } finally {
      setUpdatingStatusId((prev) => (prev === customer.id ? null : prev));
    }
  };

  const handleMarkFullPaid = async (customer: Customer) => {
    if (!user) return;
    const payment = resolveCustomerPayment(customer);
    setActionError(null);
    setUpdatingPaymentId(customer.id);
    try {
      await dbService.updateCustomerPayment(user, customer, payment.billTotal, 0);
      if (payDueId === customer.id) {
        setPayDueId(null);
        setPayDueInput('');
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update payment.');
    } finally {
      setUpdatingPaymentId((prev) => (prev === customer.id ? null : prev));
    }
  };

  const handleApplyPayDue = async (customer: Customer) => {
    if (!user) return;
    const addAmount = Number(payDueInput);
    if (Number.isNaN(addAmount) || addAmount <= 0) return;
    const payment = resolveCustomerPayment(customer);
    const nextPaid = Math.min(
      payment.billTotal > 0 ? payment.billTotal : payment.paidAmount + addAmount,
      Math.round((payment.paidAmount + addAmount) * 100) / 100
    );
    setActionError(null);
    setUpdatingPaymentId(customer.id);
    try {
      await dbService.updateCustomerPayment(user, customer, nextPaid);
      setPayDueId(null);
      setPayDueInput('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to apply payment.');
    } finally {
      setUpdatingPaymentId((prev) => (prev === customer.id ? null : prev));
    }
  };

  const handleDeleteCustomer = async (customer: Customer) => {
    if (!user) return;
    setActionError(null);
    setDeletingId(customer.id);
    try {
      await dbService.deleteCustomer(user, customer);
      setConfirmDeleteId(null);
      setSelectedIds((prev) => {
        if (!prev.has(customer.id)) return prev;
        const next = new Set(prev);
        next.delete(customer.id);
        return next;
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to delete customer.');
    } finally {
      setDeletingId((prev) => (prev === customer.id ? null : prev));
    }
  };

  const metrics = useMemo(() => {
    let totalOrders = 0;
    let totalSpent = 0;
    let totalPaidTk = 0;
    let totalDueTk = 0;
    let fullPaidCount = 0;
    let dueCount = 0;

    for (const c of businessCustomers) {
      totalOrders += c.totalOrders || 0;
      totalSpent += c.totalSpent || 0;
      const payment = resolveCustomerPayment(c);
      totalPaidTk += payment.paidAmount;
      totalDueTk += payment.dueAmount;
      if (payment.isFullPaid) fullPaidCount += 1;
      if (payment.hasDue) dueCount += 1;
    }

    return {
      totalCustomers: businessCustomers.length,
      totalOrders,
      totalSpent: Math.round(totalSpent * 100) / 100,
      totalPaidTk: Math.round(totalPaidTk * 100) / 100,
      totalDueTk: Math.round(totalDueTk * 100) / 100,
      fullPaidCount,
      dueCount,
    };
  }, [businessCustomers]);

  useEffect(() => {
    setSelectedIds(new Set());
    setConfirmDeleteId(null);
    setPayDueId(null);
    setPayDueInput('');
    setEditingCustomer(null);
    setModalOpen(false);
    setActionError(null);
  }, [activeBusiness?.id]);

  const selectedCustomers = useMemo(
    () => businessCustomers.filter((c) => selectedIds.has(c.id)),
    [businessCustomers, selectedIds]
  );

  const allFilteredSelected =
    filteredCustomers.length > 0 && filteredCustomers.every((c) => selectedIds.has(c.id));

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllFiltered = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        filteredCustomers.forEach((c) => next.delete(c.id));
      } else {
        filteredCustomers.forEach((c) => next.add(c.id));
      }
      return next;
    });
  };

  return (
    <DashboardShell
      businessName={businessName}
      fullScreenDesktop={isPcFullScreen}
      headerAction={
        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="hidden lg:inline-flex"
            onClick={() => setIsPcFullScreen((prev) => !prev)}
          >
            {isPcFullScreen ? (
              <>
                <Minimize2 className="w-3.5 h-3.5 text-emerald-600 dark:text-[#4ade80]" />
                <span>{t.customers.exitFullScreenBtn}</span>
              </>
            ) : (
              <>
                <Maximize2 className="w-3.5 h-3.5 text-emerald-600 dark:text-[#4ade80]" />
                <span>{t.customers.fullScreenBtn}</span>
              </>
            )}
          </Button>
          {selectedCustomers.length > 0 && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="flex-1 sm:flex-none min-h-[40px] md:min-h-0"
              onClick={() =>
                exportCustomersOrdersCsv(selectedCustomers, latestParcelByCustomer, serialById)
              }
            >
              <Download className="w-3.5 h-3.5 text-emerald-600 dark:text-[#4ade80] shrink-0" />
              <span>
                {t.customers.exportSelectedCsv} ({selectedCustomers.length})
              </span>
            </Button>
          )}
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="flex-1 sm:flex-none min-h-[40px] md:min-h-0"
            disabled={filteredCustomers.length === 0}
            onClick={() =>
              exportCustomersOrdersCsv(filteredCustomers, latestParcelByCustomer, serialById)
            }
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>
              {t.customers.exportAllCsv} ({filteredCustomers.length})
            </span>
          </Button>
          <Button
            size="sm"
            className="w-full sm:w-auto min-h-[40px] md:min-h-0"
            onClick={() => {
              setEditingCustomer(null);
              setModalOpen(true);
            }}
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>{t.customers.addCustomer}</span>
          </Button>
        </div>
      }
    >
      <div className="w-full max-w-none p-3 sm:p-5 lg:px-6 lg:py-6 space-y-4 sm:space-y-5 overflow-x-clip">
        {actionError && (
          <div className="rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 p-3 flex items-center justify-between gap-3 text-xs text-red-700 dark:text-red-300">
            <span>{actionError}</span>
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer shrink-0"
            >
              {t.common.close}
            </button>
          </div>
        )}
        {pathaoNotice && (
          <div className="rounded-xl border border-emerald-200 dark:border-[#22c55e]/30 bg-emerald-50 dark:bg-[#22c55e]/10 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-emerald-700 dark:text-[#4ade80]">
            <span>{pathaoNotice}</span>
            <div className="flex items-center gap-3 shrink-0">
              <Link to="/pathao" className="font-semibold underline hover:text-emerald-900 dark:hover:text-zinc-100">
                {t.nav.pathaoDelivery}
              </Link>
              <button
                type="button"
                onClick={() => setPathaoNotice(null)}
                className="text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
              >
                {t.common.close}
              </button>
            </div>
          </div>
        )}
        {/* Customer Metrics */}
        <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-4" aria-label="Customer Metrics">
          <Card className="p-3.5 sm:p-5 min-w-0">
            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400 truncate">{t.customers.savedCustomers}</p>
            <p className="text-lg sm:text-2xl font-semibold font-mono tabular-nums text-zinc-900 dark:text-zinc-100 mt-1.5 sm:mt-2 break-words">
              {metrics.totalCustomers.toLocaleString('en-BD')}
            </p>
          </Card>
          <Card className="p-3.5 sm:p-5 min-w-0">
            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400 truncate">{t.customers.recordedOrders}</p>
            <p className="text-lg sm:text-2xl font-semibold font-mono tabular-nums text-zinc-900 dark:text-zinc-100 mt-1.5 sm:mt-2 break-words">
              {metrics.totalOrders.toLocaleString('en-BD')}
            </p>
          </Card>
          <Card className="p-3.5 sm:p-5 min-w-0">
            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400 truncate">{t.customers.lifetimeValue}</p>
            <p className="text-lg sm:text-2xl font-semibold font-mono tabular-nums text-zinc-900 dark:text-zinc-100 mt-1.5 sm:mt-2 break-words">
              {formatMoney(metrics.totalSpent, 'BDT')}
            </p>
          </Card>
          <Card className="p-3.5 sm:p-5 min-w-0">
            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400 truncate">{t.customers.totalPaidTk}</p>
            <p className="text-lg sm:text-2xl font-semibold font-mono tabular-nums text-emerald-600 dark:text-[#4ade80] mt-1.5 sm:mt-2 break-words">
              {formatMoney(metrics.totalPaidTk, 'BDT')}
            </p>
            <p className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400 mt-1 truncate">
              {metrics.fullPaidCount} {t.customers.fullPaidBadge}
            </p>
          </Card>
          <Card className="p-3.5 sm:p-5 min-w-0 col-span-2 sm:col-span-1">
            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400 truncate">{t.customers.totalDueTk}</p>
            <p
              className={`text-lg sm:text-2xl font-semibold font-mono tabular-nums mt-1.5 sm:mt-2 break-words ${
                metrics.totalDueTk > 0 ? 'text-amber-600 dark:text-amber-300' : 'text-zinc-700 dark:text-zinc-300'
              }`}
            >
              {formatMoney(metrics.totalDueTk, 'BDT')}
            </p>
            <p className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400 mt-1 truncate">
              {metrics.dueCount} {t.customers.statusDue}
            </p>
          </Card>
        </section>

        {/* Order Outcome Category Counters & Filters */}
        <section
          className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 sm:gap-3"
          aria-label="Order Status Categories"
        >
          {(
            [
              {
                key: 'all' as const,
                label: t.customers.filterAllOrders,
                count: statusCounts.all,
                icon: Users,
                accent: 'text-zinc-900 dark:text-zinc-100',
                activeBorder: 'border-zinc-400 bg-zinc-100 dark:bg-zinc-800/40',
              },
              {
                key: 'booked' as const,
                label: t.customers.statusBooked,
                count: statusCounts.booked,
                icon: CalendarCheck,
                accent: 'text-sky-700 dark:text-sky-300',
                activeBorder: 'border-sky-400 dark:border-sky-500 bg-sky-50 dark:bg-sky-500/15',
              },
              {
                key: 'received' as const,
                label: t.customers.statusReceived,
                count: statusCounts.received,
                icon: CheckCircle2,
                accent: 'text-emerald-600 dark:text-[#4ade80]',
                activeBorder: 'border-emerald-400 dark:border-[#22c55e] bg-emerald-50 dark:bg-[#22c55e]/10',
              },
              {
                key: 'due' as const,
                label: t.customers.statusDue,
                count: statusCounts.due,
                icon: AlertCircle,
                accent: 'text-amber-700 dark:text-amber-300',
                activeBorder: 'border-amber-400 dark:border-amber-500 bg-amber-50 dark:bg-amber-500/15',
              },
              {
                key: 'rejected' as const,
                label: t.customers.statusRejected,
                count: statusCounts.rejected,
                icon: XCircle,
                accent: 'text-red-600 dark:text-red-400',
                activeBorder: 'border-red-400 dark:border-red-500 bg-red-50 dark:bg-red-500/10',
              },
              {
                key: 'no_call' as const,
                label: t.customers.statusNoCall,
                count: statusCounts.no_call,
                icon: PhoneMissed,
                accent: 'text-orange-700 dark:text-orange-300',
                activeBorder: 'border-orange-400 dark:border-orange-500 bg-orange-50 dark:bg-orange-500/10',
              },
              {
                key: 'pending' as const,
                label: t.customers.statusPending,
                count: statusCounts.pending,
                icon: Clock,
                accent: 'text-zinc-700 dark:text-zinc-300',
                activeBorder: 'border-zinc-400 dark:border-zinc-500 bg-zinc-100 dark:bg-zinc-800/50',
              },
            ] as const
          ).map((cat) => {
            const Icon = cat.icon;
            const active = statusFilter === cat.key;
            return (
              <button
                key={cat.key}
                type="button"
                onClick={() => setStatusFilter(cat.key)}
                className={`text-left p-3 sm:p-3.5 rounded-xl border transition-colors cursor-pointer flex flex-col justify-between gap-1.5 min-h-[76px] shadow-xs dark:shadow-none ${
                  cat.key === 'all' ? 'col-span-2 lg:col-span-1' : ''
                } ${
                  active
                    ? cat.activeBorder
                    : 'bg-white dark:bg-[#121214] border-zinc-200 dark:border-[#27272a] hover:border-zinc-400 dark:hover:border-zinc-600'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-zinc-600 dark:text-zinc-300 leading-snug">
                    {cat.label}
                  </span>
                  <Icon className={`w-4 h-4 shrink-0 ${cat.accent}`} />
                </div>
                <p className={`text-lg sm:text-xl font-semibold font-mono tabular-nums ${cat.accent}`}>
                  {cat.count.toLocaleString('en-BD')}
                </p>
              </button>
            );
          })}
        </section>

        {/* Search & Selection Bar */}
        <Card className="p-3.5 sm:p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-zinc-400 dark:text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t.customers.searchPlaceholder}
                className="w-full pl-9 pr-3 py-2 min-h-[42px] sm:min-h-0 text-base sm:text-sm bg-zinc-50 dark:bg-[#09090b] text-zinc-900 dark:text-zinc-100 border border-zinc-300 dark:border-[#27272a] rounded-lg placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-[#22c55e]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2.5">
              {filteredCustomers.length > 0 && (
                <label className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-zinc-50 dark:bg-[#09090b] border border-zinc-200 dark:border-[#27272a] text-xs text-zinc-700 dark:text-zinc-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={allFilteredSelected}
                    onChange={toggleSelectAllFiltered}
                    className="w-4 h-4 rounded border-zinc-300 dark:border-[#27272a] bg-white dark:bg-[#09090b] accent-[#22c55e] cursor-pointer"
                  />
                  <span>{t.customers.selectAllVisible}</span>
                </label>
              )}
              <span className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400 shrink-0">
                {t.customers.showingOf} {filteredCustomers.length} / {businessCustomers.length} {t.customers.customersWord}
              </span>
            </div>
          </div>

          {selectedCustomers.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-zinc-200 dark:border-[#27272a] text-xs">
              <span className="font-medium text-emerald-700 dark:text-[#4ade80] font-mono tabular-nums">
                {selectedCustomers.length} {t.customers.selectedCountWord}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  onClick={() =>
                    exportCustomersOrdersCsv(selectedCustomers, latestParcelByCustomer, serialById)
                  }
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    {t.customers.exportSelectedCsv} ({selectedCustomers.length})
                  </span>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setSelectedIds(new Set())}
                >
                  {t.customers.clearSelection}
                </Button>
              </div>
            </div>
          )}
        </Card>

        {/* Customers Directory Table */}
        <Card className="overflow-hidden">
          {loading ? (
            <div className="p-6 space-y-3">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-12 bg-zinc-200 dark:bg-zinc-900 rounded-lg animate-pulse" />
              ))}
            </div>
          ) : filteredCustomers.length === 0 ? (
            <div className="p-10 sm:p-12 text-center">
              <Users className="w-8 h-8 text-zinc-400 dark:text-zinc-600 mx-auto mb-3" />
              <p className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">{t.customers.noCustomersTitle}</p>
              <p className="text-xs text-zinc-500 mt-1">
                {t.customers.noCustomersDesc}
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {statusFilter !== 'all' && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setStatusFilter('all')}
                  >
                    {t.customers.filterAllOrders}
                  </Button>
                )}
                <Button
                  size="sm"
                  onClick={() => {
                    setEditingCustomer(null);
                    setModalOpen(true);
                  }}
                >
                  <Plus className="w-3.5 h-3.5" />
                  {t.customers.addFirstCustomer}
                </Button>
              </div>
            </div>
          ) : (
            <>
              {/* Mobile & Tablet Customer Cards (zero horizontal scroll) */}
              <div className="lg:hidden grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:gap-4 md:p-4 divide-zinc-200 dark:divide-[#27272a]">
                {filteredCustomers.map((c) => {
                  const fullAddress = [c.address, c.area, c.zone, c.district]
                    .filter(Boolean)
                    .join(', ');
                  const summary = getCustomerOrderSummary(c);
                  const deliveryCharge = summary.deliveryCharge;
                  const orderTotal = summary.orderTotal;
                  const hasOrderMeta = Boolean(
                    summary.items.length > 0 ||
                      deliveryCharge > 0 ||
                      c.orderDetails ||
                      c.merchantOrderId ||
                      c.itemType
                  );

                  const serialNo = serialById[c.id] ?? 1;
                  const displayOrderDate = c.orderDate || c.lastOrderDate || '—';
                  const isSelected = selectedIds.has(c.id);
                  const payment = resolveCustomerPayment(c);

                  return (
                    <div
                      key={c.id}
                      className={`p-3.5 sm:p-4 md:rounded-xl md:border md:border-zinc-200 dark:md:border-[#27272a] space-y-3 min-w-0 overflow-hidden transition-colors ${
                        isSelected ? 'bg-emerald-50/70 dark:bg-[#22c55e]/5 md:border-emerald-300 dark:md:border-[#22c55e]/40' : 'md:bg-zinc-50/70 dark:md:bg-[#121214]'
                      }`}
                    >
                      {/* Serial Number & Order Date First */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-zinc-200 dark:border-[#27272a]/70">
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelectOne(c.id)}
                            aria-label={`Select #${serialNo} ${c.name}`}
                            className="w-4 h-4 rounded border-zinc-300 dark:border-[#27272a] bg-white dark:bg-[#09090b] accent-[#22c55e] cursor-pointer shrink-0"
                          />
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-[#22c55e]/15 border border-emerald-200 dark:border-[#22c55e]/30 font-mono tabular-nums text-xs font-semibold text-emerald-700 dark:text-[#4ade80] shrink-0">
                            #{serialNo}
                          </span>
                          <span className="font-mono tabular-nums text-xs text-zinc-600 dark:text-zinc-300 truncate">
                            {displayOrderDate}
                          </span>
                        </div>
                        <span className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate max-w-full">
                          {c.numberOption || 'Call / Phone'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 break-words">{c.name}</p>
                          {c.email && (
                            <p className="text-xs text-zinc-500 dark:text-zinc-400 break-all mt-0.5">{c.email}</p>
                          )}
                        </div>
                        <div className="shrink-0">
                          <span className="block font-mono tabular-nums text-xs text-emerald-600 dark:text-[#4ade80]">
                            {c.phone}
                          </span>
                        </div>
                      </div>

                      {fullAddress && (
                        <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed break-words">{fullAddress}</p>
                      )}

                      {hasOrderMeta && (
                        <div className="p-2.5 rounded-lg bg-zinc-50 dark:bg-[#09090b] border border-zinc-200 dark:border-[#27272a] space-y-1.5 text-xs min-w-0">
                          {summary.items.length > 0 ? (
                            <div className="space-y-1">
                              {summary.items.map((item, idx) => {
                                const lineTotal =
                                  Math.round(item.quantity * item.unitPrice * 100) / 100;
                                return (
                                  <div
                                    key={item.id || `${c.id}-item-${idx}`}
                                    className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5"
                                  >
                                    <span className="font-medium text-zinc-900 dark:text-zinc-100 break-words min-w-0">
                                      {summary.items.length > 1 ? `${idx + 1}. ` : ''}
                                      {item.productName || 'Order Item'}
                                      {item.productSize && (
                                        <span className="ml-1 text-[11px] font-normal text-zinc-500 dark:text-zinc-400">
                                          ({item.productSize})
                                        </span>
                                      )}
                                    </span>
                                    {(item.unitPrice > 0 || item.quantity > 0) && (
                                      <span className="font-mono tabular-nums text-[11px] text-zinc-600 dark:text-zinc-300 shrink-0">
                                        {item.quantity > 0 ? `${item.quantity} × ` : ''}
                                        {item.unitPrice > 0 ? formatMoney(item.unitPrice, 'BDT') : ''}
                                        {lineTotal > 0 && summary.items.length > 1
                                          ? ` = ${formatMoney(lineTotal, 'BDT')}`
                                          : ''}
                                      </span>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          ) : (
                            <span className="font-medium text-zinc-900 dark:text-zinc-100">
                              Order Item
                            </span>
                          )}

                          {(deliveryCharge > 0 || orderTotal > 0) && (
                            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 pt-1 border-t border-zinc-200/70 dark:border-[#27272a]/70 text-[11px] font-mono tabular-nums">
                              <span className="text-zinc-500 dark:text-zinc-400">
                                {deliveryCharge > 0
                                  ? `${t.customers.deliveryChargeShort}: +${formatMoney(deliveryCharge, 'BDT')}`
                                  : t.customers.orderTotalLabel}
                              </span>
                              {orderTotal > 0 && (
                                <span className="text-emerald-600 dark:text-[#4ade80] font-semibold">
                                  {formatMoney(orderTotal, 'BDT')}
                                </span>
                              )}
                            </div>
                          )}

                          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono break-words">
                            {c.itemType === 'document' ? 'document' : 'parcel'} ·{' '}
                            {c.itemWeight && c.itemWeight > 0 ? c.itemWeight : 0.5} kg
                            {c.merchantOrderId ? ` · #${c.merchantOrderId}` : ''}
                            {c.storeName ? ` · ${c.storeName}` : ''}
                          </p>
                          {c.orderDetails && (
                            <p className="text-[11px] text-zinc-600 dark:text-zinc-300 leading-relaxed pt-0.5 break-words">
                              {c.orderDetails}
                            </p>
                          )}
                        </div>
                      )}

                      <div className="p-2.5 rounded-lg bg-zinc-50 dark:bg-[#09090b] border border-zinc-200 dark:border-[#27272a] space-y-2 text-xs min-w-0">
                        <div className="grid grid-cols-2 gap-2">
                          <div className="min-w-0">
                            <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">{t.customers.orders}</span>
                            <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-100 font-medium">
                              {c.totalOrders || 0}
                            </span>
                          </div>
                          <div className="text-right min-w-0">
                            <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">
                              {t.customers.totalSpent}
                            </span>
                            <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-100 font-semibold break-words">
                              {formatMoney(c.totalSpent || 0, 'BDT')}
                            </span>
                          </div>
                        </div>

                        <div className="pt-2 border-t border-zinc-200 dark:border-[#27272a]/70 flex flex-col gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {payment.isFullPaid ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-[#22c55e]/15 border border-emerald-200 dark:border-[#22c55e]/30 text-[11px] font-semibold text-emerald-700 dark:text-[#4ade80]">
                                {t.customers.fullPaidBadge}
                              </span>
                            ) : payment.hasDue ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/40 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                                {payment.paidAmount > 0
                                  ? t.customers.partialDueBadge
                                  : t.customers.duePendingBadge}
                              </span>
                            ) : null}
                            <span className="font-mono tabular-nums text-[11px] text-emerald-600 dark:text-[#4ade80]">
                              {t.customers.paidTkLabel.replace(' (৳)', '')}: {formatMoney(payment.paidAmount, 'BDT')}
                            </span>
                            <span className="text-zinc-400 dark:text-zinc-600">·</span>
                            <span
                              className={`font-mono tabular-nums text-[11px] ${
                                payment.hasDue ? 'text-amber-700 dark:text-amber-300 font-semibold' : 'text-zinc-500 dark:text-zinc-400'
                              }`}
                            >
                              {t.customers.dueTkLabel.replace(' (৳)', '')}: {formatMoney(payment.dueAmount, 'BDT')}
                            </span>
                          </div>

                          {payment.hasDue && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                disabled={updatingPaymentId === c.id}
                                onClick={() => {
                                  setPayDueId((prev) => (prev === c.id ? null : c.id));
                                  setPayDueInput(String(payment.dueAmount));
                                }}
                                className="px-2.5 py-1.5 min-h-[34px] text-[11px] font-medium rounded-md border border-amber-200 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/20 cursor-pointer"
                              >
                                {t.customers.payDueBtn}
                              </button>
                              <button
                                type="button"
                                disabled={updatingPaymentId === c.id}
                                onClick={() => void handleMarkFullPaid(c)}
                                className="px-2.5 py-1.5 min-h-[34px] text-[11px] font-semibold rounded-md border border-emerald-200 dark:border-[#22c55e]/40 bg-emerald-50 dark:bg-[#22c55e]/15 text-emerald-700 dark:text-[#4ade80] hover:bg-emerald-100 dark:hover:bg-[#22c55e]/25 cursor-pointer"
                              >
                                {t.customers.markPaidBtn}
                              </button>
                            </div>
                          )}
                        </div>

                        {payDueId === c.id && payment.hasDue && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-1">
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={payDueInput}
                              onChange={(e) => setPayDueInput(e.target.value)}
                              placeholder={t.customers.addPaidPlaceholder}
                              className="flex-1 min-w-[110px] px-2.5 py-1.5 min-h-[38px] text-base sm:text-xs font-mono bg-white dark:bg-[#121214] text-zinc-900 dark:text-zinc-100 border border-zinc-300 dark:border-[#27272a] rounded-lg focus:outline-none focus:border-[#22c55e]"
                            />
                            <button
                              type="button"
                              disabled={updatingPaymentId === c.id}
                              onClick={() => void handleApplyPayDue(c)}
                              className="px-3 py-1.5 min-h-[38px] text-xs font-semibold rounded-lg bg-[#22c55e] text-zinc-950 cursor-pointer"
                            >
                              {t.customers.applyPayBtn}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setPayDueId(null);
                                setPayDueInput('');
                              }}
                              className="px-2.5 py-1.5 min-h-[38px] text-xs text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                            >
                              {t.common.close}
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="space-y-2">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-2">
                          <label
                            htmlFor={`mobile-order-status-${c.id}`}
                            className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400"
                          >
                            {t.customers.orderStatusLabel}
                          </label>
                          <select
                            id={`mobile-order-status-${c.id}`}
                            value={c.orderStatus || 'pending'}
                            disabled={updatingStatusId === c.id}
                            onChange={(e) =>
                              void handleQuickStatusChange(
                                c,
                                e.target.value as CustomerOrderStatus
                              )
                            }
                            className={`w-full sm:w-auto sm:min-w-[190px] min-w-0 px-2.5 py-1.5 min-h-[40px] text-base sm:text-xs font-medium rounded-lg border focus:outline-none focus:border-[#22c55e] cursor-pointer ${getOrderStatusSelectStyle(
                              c.orderStatus || 'pending'
                            )}`}
                          >
                            <option value="pending">{t.customers.statusPending}</option>
                            <option value="booked">{t.customers.statusBooked}</option>
                            <option value="received">{t.customers.statusReceived}</option>
                            <option value="due">{t.customers.statusDue}</option>
                            <option value="rejected">{t.customers.statusRejected}</option>
                            <option value="no_call">{t.customers.statusNoCall}</option>
                          </select>
                        </div>

                        {(c.orderStatus || 'pending') === 'booked' && (
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-2 p-2.5 rounded-lg bg-sky-50 dark:bg-sky-500/10 border border-sky-200 dark:border-sky-500/30">
                            <label
                              htmlFor={`mobile-booked-date-${c.id}`}
                              className="text-[11px] font-medium text-sky-700 dark:text-sky-300"
                            >
                              {t.customers.bookedDateLabel}
                            </label>
                            <input
                              id={`mobile-booked-date-${c.id}`}
                              type="date"
                              value={c.bookedDate || getTodayDhakaDate()}
                              disabled={updatingStatusId === c.id}
                              onChange={(e) =>
                                void handleQuickBookedDateChange(c, e.target.value)
                              }
                              className="w-full sm:w-auto min-w-0 px-2.5 py-1.5 min-h-[38px] text-base sm:text-xs font-mono bg-white dark:bg-[#09090b] text-sky-800 dark:text-sky-200 border border-sky-300 dark:border-sky-500/40 rounded-lg focus:outline-none focus:border-sky-400"
                            />
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          className="flex-1 min-w-[120px] min-h-[40px] overflow-hidden"
                          onClick={() => {
                            setPathaoCustomer(c);
                            setPathaoModalOpen(true);
                          }}
                        >
                          <Truck className="w-3.5 h-3.5 text-emerald-600 dark:text-[#4ade80] shrink-0" />
                          <span className="truncate">
                            {latestParcelByCustomer[c.id]?.consignmentId
                              ? latestParcelByCustomer[c.id].consignmentId
                              : t.customers.sendToPathaoBtn}
                          </span>
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          className="flex-1 min-w-[100px] min-h-[40px]"
                          onClick={() =>
                            navigate('/receipts', {
                              state: { customer: c, fromCustomerOrder: true },
                            })
                          }
                        >
                          <FileText className="w-3.5 h-3.5 text-emerald-600 dark:text-[#4ade80] shrink-0" />
                          <span className="truncate">{t.customers.receiptBtn}</span>
                        </Button>
                        <div className="flex items-center gap-2 ml-auto shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingCustomer(c);
                              setModalOpen(true);
                            }}
                            aria-label={`Edit ${c.name}`}
                            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center bg-zinc-50 dark:bg-[#09090b] border border-zinc-200 dark:border-[#27272a] text-zinc-600 dark:text-zinc-300 hover:text-emerald-600 dark:hover:text-[#4ade80] rounded-lg cursor-pointer"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          {confirmDeleteId === c.id ? (
                            <div className="inline-flex items-center gap-2 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 rounded-lg px-2.5 min-h-[40px]">
                              <button
                                type="button"
                                disabled={deletingId === c.id}
                                onClick={() => void handleDeleteCustomer(c)}
                                className="text-xs font-semibold text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 disabled:opacity-50 cursor-pointer"
                              >
                                {t.common.delete}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="text-xs text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                              >
                                {t.common.no}
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(c.id)}
                              aria-label={`Delete ${c.name}`}
                              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center bg-zinc-50 dark:bg-[#09090b] border border-zinc-200 dark:border-[#27272a] text-zinc-600 dark:text-zinc-300 hover:text-red-600 dark:hover:text-red-400 rounded-lg cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Full-Width Customers Table (fits cleanly without horizontal scroll) */}
              <div className="hidden lg:block w-full overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-zinc-200 dark:border-[#27272a] bg-zinc-50 dark:bg-[#121214] text-xs font-medium text-zinc-600 dark:text-zinc-400">
                      <th className="py-3 pl-4 pr-2 w-9">
                        <input
                          type="checkbox"
                          checked={allFilteredSelected}
                          onChange={toggleSelectAllFiltered}
                          aria-label={t.customers.selectAllVisible}
                          className="w-4 h-4 rounded border-zinc-300 dark:border-[#27272a] bg-white dark:bg-[#09090b] accent-[#22c55e] cursor-pointer"
                        />
                      </th>
                      <th className="py-3 px-3 whitespace-nowrap">
                        {t.customers.serialNoCol} / {t.customers.orderDateCol}
                      </th>
                      <th className="py-3 px-3">{t.customers.customer} & {t.customers.bdPhone}</th>
                      <th className="py-3 px-3">{t.customers.districtAddress}</th>
                      <th className="py-3 px-3">{t.customers.orderProductCol}</th>
                      <th className="py-3 px-3">{t.customers.orderStatusLabel}</th>
                      <th className="py-3 px-3">{t.customers.paymentCol}</th>
                      <th className="py-3 px-3 text-right whitespace-nowrap">
                        {t.customers.orders} / {t.customers.totalSpent}
                      </th>
                      <th className="py-3 pl-3 pr-4 text-right whitespace-nowrap">{t.common.actions}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200 dark:divide-[#27272a] text-sm">
                    {filteredCustomers.map((c) => {
                      const serialNo = serialById[c.id] ?? 1;
                      const displayOrderDate = c.orderDate || c.lastOrderDate || '—';
                      const summary = getCustomerOrderSummary(c);
                      const deliveryCharge = summary.deliveryCharge;
                      const orderTotal = summary.orderTotal;
                      const isSelected = selectedIds.has(c.id);
                      const payment = resolveCustomerPayment(c);

                      return (
                        <tr
                          key={c.id}
                          className={`hover:bg-zinc-50 dark:hover:bg-zinc-900/60 transition-colors align-top ${
                            isSelected ? 'bg-emerald-50/70 dark:bg-[#22c55e]/5' : ''
                          }`}
                        >
                          <td className="py-3 pl-4 pr-2 w-9">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleSelectOne(c.id)}
                              aria-label={`Select #${serialNo} ${c.name}`}
                              className="mt-0.5 w-4 h-4 rounded border-zinc-300 dark:border-[#27272a] bg-white dark:bg-[#09090b] accent-[#22c55e] cursor-pointer"
                            />
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-[#22c55e]/15 border border-emerald-200 dark:border-[#22c55e]/30 font-mono tabular-nums text-xs font-semibold text-emerald-700 dark:text-[#4ade80]">
                              #{serialNo}
                            </span>
                            <p className="font-mono tabular-nums text-[11px] text-zinc-500 dark:text-zinc-400 mt-1">
                              {displayOrderDate}
                            </p>
                          </td>
                          <td className="py-3 px-3 min-w-[160px] max-w-[220px]">
                            <p className="font-medium text-zinc-900 dark:text-zinc-100 break-words">{c.name}</p>
                            <p className="font-mono tabular-nums text-xs text-emerald-600 dark:text-[#4ade80] mt-0.5">
                              {c.phone}
                            </p>
                            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 truncate">
                              {c.numberOption || 'Call / Phone'}
                              {c.email ? ` · ${c.email}` : ''}
                            </p>
                          </td>
                          <td className="py-3 px-3 text-xs text-zinc-600 dark:text-zinc-300 min-w-[160px] max-w-[240px]">
                            {c.address && <p className="line-clamp-2 break-words">{c.address}</p>}
                            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 break-words">
                              {[c.district, c.zone, c.area].filter(Boolean).join(' · ')}
                            </p>
                          </td>
                          <td className="py-3 px-3 text-xs min-w-[205px] max-w-[280px]">
                            <div className="space-y-1">
                              {summary.items.length > 0 && (
                                <div className="space-y-0.5">
                                  {summary.items.map((item, idx) => {
                                    const lineTotal =
                                      Math.round(item.quantity * item.unitPrice * 100) / 100;
                                    return (
                                      <div
                                        key={item.id || `${c.id}-tbl-${idx}`}
                                        className="break-words"
                                      >
                                        <span className="font-medium text-zinc-900 dark:text-zinc-100">
                                          {summary.items.length > 1 ? `${idx + 1}. ` : ''}
                                          {item.productName || 'Item'}
                                        </span>
                                        {(item.productSize || item.unitPrice > 0 || item.quantity > 0) && (
                                          <span className="block text-[11px] text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                                            {item.productSize ? `${t.customers.sizeWord}: ${item.productSize}` : ''}
                                            {item.productSize && item.unitPrice > 0 ? ' · ' : ''}
                                            {item.unitPrice > 0
                                              ? `${item.quantity > 0 ? `${item.quantity} × ` : ''}${formatMoney(item.unitPrice, 'BDT')}${
                                                  lineTotal > 0 && summary.items.length > 1
                                                    ? ` = ${formatMoney(lineTotal, 'BDT')}`
                                                    : ''
                                                }`
                                              : ''}
                                          </span>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                              {(deliveryCharge > 0 || (orderTotal > 0 && summary.items.length > 1)) && (
                                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono tabular-nums break-words">
                                  {deliveryCharge > 0
                                    ? `${t.customers.deliveryChargeShort}: +${formatMoney(deliveryCharge, 'BDT')}`
                                    : ''}
                                  {orderTotal > 0
                                    ? `${deliveryCharge > 0 ? ' · ' : ''}${t.customers.orderTotalLabel}: ${formatMoney(orderTotal, 'BDT')}`
                                    : ''}
                                </p>
                              )}
                              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono break-words">
                                {c.itemType === 'document' ? 'document' : 'parcel'} ·{' '}
                                {c.itemWeight && c.itemWeight > 0 ? c.itemWeight : 0.5} kg
                                {c.merchantOrderId ? ` · #${c.merchantOrderId}` : ''}
                              </p>
                              {c.orderDetails && (
                                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 line-clamp-2 break-words">
                                  {c.orderDetails}
                                </p>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-3 min-w-[155px]">
                            <div className="space-y-1.5">
                              <select
                                aria-label={`${t.customers.orderStatusLabel} for ${c.name}`}
                                value={c.orderStatus || 'pending'}
                                disabled={updatingStatusId === c.id}
                                onChange={(e) =>
                                  void handleQuickStatusChange(
                                    c,
                                    e.target.value as CustomerOrderStatus
                                  )
                                }
                                className={`w-full px-2.5 py-1.5 text-xs font-medium rounded-lg border focus:outline-none focus:border-[#22c55e] cursor-pointer ${getOrderStatusSelectStyle(
                                  c.orderStatus || 'pending'
                                )}`}
                              >
                                <option value="pending">{t.customers.statusPending}</option>
                                <option value="booked">{t.customers.statusBooked}</option>
                                <option value="received">{t.customers.statusReceived}</option>
                                <option value="due">{t.customers.statusDue}</option>
                                <option value="rejected">{t.customers.statusRejected}</option>
                                <option value="no_call">{t.customers.statusNoCall}</option>
                              </select>
                              {(c.orderStatus || 'pending') === 'booked' && (
                                <div className="flex items-center gap-1.5">
                                  <span className="text-[10px] font-medium text-sky-700 dark:text-sky-300 whitespace-nowrap">
                                    {t.customers.bookedDateLabel}:
                                  </span>
                                  <input
                                    type="date"
                                    aria-label={`${t.customers.bookedDateLabel} for ${c.name}`}
                                    value={c.bookedDate || getTodayDhakaDate()}
                                    disabled={updatingStatusId === c.id}
                                    onChange={(e) =>
                                      void handleQuickBookedDateChange(c, e.target.value)
                                    }
                                    className="px-1.5 py-0.5 text-[11px] font-mono bg-white dark:bg-[#09090b] text-sky-800 dark:text-sky-200 border border-sky-300 dark:border-sky-500/40 rounded focus:outline-none focus:border-sky-400"
                                  />
                                </div>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-xs whitespace-nowrap">
                            <div className="space-y-1">
                              <div className="flex items-center gap-1.5">
                                {payment.isFullPaid ? (
                                  <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-[#22c55e]/15 border border-emerald-200 dark:border-[#22c55e]/30 text-[11px] font-semibold text-emerald-700 dark:text-[#4ade80]">
                                    {t.customers.fullPaidBadge}
                                  </span>
                                ) : payment.hasDue ? (
                                  <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/40 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                                    {payment.paidAmount > 0
                                      ? t.customers.partialDueBadge
                                      : t.customers.duePendingBadge}
                                  </span>
                                ) : (
                                  <span className="text-[11px] text-zinc-400 dark:text-zinc-500">—</span>
                                )}
                              </div>
                              <p className="font-mono tabular-nums text-[11px] text-emerald-600 dark:text-[#4ade80]">
                                {t.customers.paidTkLabel.replace(' (৳)', '')}: {formatMoney(payment.paidAmount, 'BDT')}
                              </p>
                              <p
                                className={`font-mono tabular-nums text-[11px] ${
                                  payment.hasDue ? 'text-amber-700 dark:text-amber-300 font-semibold' : 'text-zinc-500'
                                }`}
                              >
                                {t.customers.dueTkLabel.replace(' (৳)', '')}: {formatMoney(payment.dueAmount, 'BDT')}
                              </p>
                              {payment.hasDue && (
                                <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                  {payDueId === c.id ? (
                                    <div className="flex items-center gap-1">
                                      <input
                                        type="number"
                                        min="0"
                                        step="0.01"
                                        value={payDueInput}
                                        onChange={(e) => setPayDueInput(e.target.value)}
                                        placeholder={t.customers.addPaidPlaceholder}
                                        className="w-20 px-1.5 py-0.5 text-[11px] font-mono bg-zinc-50 dark:bg-[#09090b] text-zinc-900 dark:text-zinc-100 border border-zinc-300 dark:border-[#27272a] rounded focus:outline-none focus:border-[#22c55e]"
                                      />
                                      <button
                                        type="button"
                                        disabled={updatingPaymentId === c.id}
                                        onClick={() => void handleApplyPayDue(c)}
                                        className="px-1.5 py-0.5 text-[11px] font-semibold rounded bg-[#22c55e] text-zinc-950 cursor-pointer"
                                      >
                                        {t.customers.applyPayBtn}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setPayDueId(null);
                                          setPayDueInput('');
                                        }}
                                        className="px-1 py-0.5 text-[11px] text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                                      >
                                        ×
                                      </button>
                                    </div>
                                  ) : (
                                    <>
                                      <button
                                        type="button"
                                        disabled={updatingPaymentId === c.id}
                                        onClick={() => {
                                          setPayDueId(c.id);
                                          setPayDueInput(String(payment.dueAmount));
                                        }}
                                        className="px-1.5 py-0.5 text-[10px] font-medium rounded border border-amber-200 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/20 cursor-pointer"
                                      >
                                        {t.customers.payDueBtn}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={updatingPaymentId === c.id}
                                        onClick={() => void handleMarkFullPaid(c)}
                                        className="px-1.5 py-0.5 text-[10px] font-semibold rounded border border-emerald-200 dark:border-[#22c55e]/40 bg-emerald-50 dark:bg-[#22c55e]/15 text-emerald-700 dark:text-[#4ade80] hover:bg-emerald-100 dark:hover:bg-[#22c55e]/25 cursor-pointer"
                                      >
                                        {t.customers.markPaidBtn}
                                      </button>
                                    </>
                                  )}
                                </div>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-right whitespace-nowrap">
                            <p className="font-mono tabular-nums font-medium text-zinc-900 dark:text-zinc-100">
                              {formatMoney(c.totalSpent || 0, 'BDT')}
                            </p>
                            <p className="font-mono tabular-nums text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                              {c.totalOrders || 0} {t.dashboard.ordersWord}
                            </p>
                          </td>
                          <td className="py-3 pl-3 pr-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                onClick={() => {
                                  setPathaoCustomer(c);
                                  setPathaoModalOpen(true);
                                }}
                                title={
                                  latestParcelByCustomer[c.id]
                                    ? `Pathao: ${latestParcelByCustomer[c.id].orderStatus}`
                                    : t.pathao.modalTitle
                                }
                              >
                                <Truck className="w-3.5 h-3.5 text-emerald-600 dark:text-[#4ade80]" />
                                <span className="hidden xl:inline">
                                  {latestParcelByCustomer[c.id]?.consignmentId
                                    ? latestParcelByCustomer[c.id].consignmentId
                                    : t.customers.sendToPathaoBtn}
                                </span>
                              </Button>
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                onClick={() =>
                                  navigate('/receipts', {
                                    state: { customer: c, fromCustomerOrder: true },
                                  })
                                }
                                title={t.customers.receiptBtn}
                              >
                                <FileText className="w-3.5 h-3.5 text-emerald-600 dark:text-[#4ade80]" />
                                <span className="hidden xl:inline">{t.customers.receiptBtn}</span>
                              </Button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCustomer(c);
                                  setModalOpen(true);
                                }}
                                aria-label={`Edit ${c.name}`}
                                className="p-1.5 text-zinc-500 dark:text-zinc-400 hover:text-emerald-600 dark:hover:text-[#4ade80] rounded-md cursor-pointer"
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                              {confirmDeleteId === c.id ? (
                                <div className="inline-flex items-center gap-1 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 rounded px-2 py-0.5">
                                  <button
                                    type="button"
                                    disabled={deletingId === c.id}
                                    onClick={() => void handleDeleteCustomer(c)}
                                    className="text-xs font-semibold text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 disabled:opacity-50 cursor-pointer"
                                  >
                                    {t.common.delete}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="text-xs text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                                  >
                                    {t.common.no}
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(c.id)}
                                  aria-label={`Delete ${c.name}`}
                                  className="p-1.5 text-zinc-500 dark:text-zinc-400 hover:text-red-600 dark:hover:text-red-400 rounded-md cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>
      </div>

      {user && (
        <CustomerModal
          open={modalOpen}
          user={user}
          editingCustomer={editingCustomer}
          nextSerialNumber={
            editingCustomer
              ? serialById[editingCustomer.id] || nextSerialNumber
              : nextSerialNumber
          }
          onClose={() => {
            setModalOpen(false);
            setEditingCustomer(null);
          }}
          onSavedAndSendPathao={(savedCustomer) => {
            setPathaoCustomer(savedCustomer);
            setPathaoModalOpen(true);
          }}
        />
      )}

      {user && (
        <PathaoDispatchModal
          open={pathaoModalOpen}
          user={user}
          customer={pathaoCustomer}
          onClose={() => {
            setPathaoModalOpen(false);
            setPathaoCustomer(null);
          }}
          onSuccess={(result) => {
            setPathaoNotice(
              result.mode === 'api'
                ? `${t.pathao.dispatchSuccessPrefix} ${result.consignmentId}`
                : t.pathao.queueSuccessMsg
            );
          }}
        />
      )}
    </DashboardShell>
  );
};
