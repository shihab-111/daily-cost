import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, Truck } from 'lucide-react';
import {
  AppUser,
  Customer,
  CustomerNumberOption,
  CustomerOrderStatus,
} from '../../types';
import { useLanguage } from '../../context/LanguageContext';
import { useMode } from '../../context/ModeContext';
import { useProducts, useSettings } from '../../hooks/useBusinessData';
import { dbService } from '../../lib/api/db';
import { customerSchema } from '../../lib/validators/schemas';
import {
  BD_DISTRICTS,
  CUSTOMER_NUMBER_OPTIONS,
  convertToBdt,
  formatMoney,
  getCustomerOrderItems,
  getTodayDhakaDate,
  PRODUCT_SIZE_PRESETS,
  resolveCustomerPayment,
} from '../../lib/utils';
import { Button, Input, Modal, Select } from '../ui';

interface CustomerModalProps {
  open: boolean;
  user: AppUser;
  editingCustomer: Customer | null;
  nextSerialNumber?: number;
  onClose: () => void;
  onSavedAndSendPathao?: (customer: Customer) => void;
}

interface OrderProductDraft {
  id: string;
  productName: string;
  productSize: string;
  quantity: string;
  unitPrice: string;
}

function createEmptyProductDraft(index: number): OrderProductDraft {
  return {
    id: `item_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 6)}`,
    productName: '',
    productSize: '',
    quantity: '1',
    unitPrice: '',
  };
}

function computeSubtotalFromDrafts(rows: OrderProductDraft[]): number {
  return (
    Math.round(
      rows.reduce(
        (sum, row) =>
          sum + Math.max(0, Number(row.quantity) || 0) * Math.max(0, Number(row.unitPrice) || 0),
        0
      ) * 100
    ) / 100
  );
}

export const CustomerModal: React.FC<CustomerModalProps> = ({
  open,
  user,
  editingCustomer,
  nextSerialNumber = 1,
  onClose,
  onSavedAndSendPathao,
}) => {
  const { t } = useLanguage();
  const { activeBusinessId, matchesBusiness } = useMode();
  const { products } = useProducts(user, open);
  const { settings } = useSettings(user, open);

  const [serialNumber, setSerialNumber] = useState('1');
  const [orderDate, setOrderDate] = useState(getTodayDhakaDate());
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [numberOption, setNumberOption] = useState<CustomerNumberOption>('Call / Phone');
  const [email, setEmail] = useState('');
  const [district, setDistrict] = useState<string>('Dhaka');
  const [zone, setZone] = useState('');
  const [area, setArea] = useState('');
  const [address, setAddress] = useState('');

  const [itemType, setItemType] = useState<'parcel' | 'document'>('parcel');
  const [storeName, setStoreName] = useState('');
  const [merchantOrderId, setMerchantOrderId] = useState('');
  const [itemWeight, setItemWeight] = useState('0.5');
  const [productRows, setProductRows] = useState<OrderProductDraft[]>([
    createEmptyProductDraft(1),
  ]);
  const [deliveryCharge, setDeliveryCharge] = useState('');
  const [paidAmount, setPaidAmount] = useState('');
  const [dueAmount, setDueAmount] = useState('');
  const [bookedDate, setBookedDate] = useState('');
  const [orderDetails, setOrderDetails] = useState('');
  const [orderStatus, setOrderStatus] = useState<CustomerOrderStatus>('pending');
  const [notes, setNotes] = useState('');
  const [recordAsNewOrder, setRecordAsNewOrder] = useState(false);

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const businessProducts = useMemo(
    () => products.filter((p) => matchesBusiness(p.businessId)),
    [products, matchesBusiness]
  );

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setRecordAsNewOrder(false);
    if (editingCustomer) {
      setSerialNumber(
        String(
          editingCustomer.serialNumber && editingCustomer.serialNumber > 0
            ? editingCustomer.serialNumber
            : nextSerialNumber
        )
      );
      setOrderDate(
        editingCustomer.orderDate || editingCustomer.lastOrderDate || getTodayDhakaDate()
      );
      setName(editingCustomer.name);
      setPhone(editingCustomer.phone);
      setNumberOption(editingCustomer.numberOption || 'Call / Phone');
      setEmail(editingCustomer.email);
      setDistrict(editingCustomer.district || 'Dhaka');
      setZone(editingCustomer.zone || '');
      setArea(editingCustomer.area || '');
      setAddress(editingCustomer.address);
      setItemType(editingCustomer.itemType === 'document' ? 'document' : 'parcel');
      setStoreName(editingCustomer.storeName || '');
      setMerchantOrderId(editingCustomer.merchantOrderId || '');
      setItemWeight(
        editingCustomer.itemWeight && editingCustomer.itemWeight > 0
          ? String(editingCustomer.itemWeight)
          : '0.5'
      );

      const existingItems = getCustomerOrderItems(editingCustomer);
      if (existingItems.length > 0) {
        setProductRows(
          existingItems.map((it, idx) => ({
            id: it.id || `item_${idx + 1}`,
            productName: it.productName || '',
            productSize: it.productSize || '',
            quantity: it.quantity > 0 ? String(it.quantity) : '1',
            unitPrice: it.unitPrice > 0 ? String(it.unitPrice) : '',
          }))
        );
      } else {
        setProductRows([createEmptyProductDraft(1)]);
      }

      setDeliveryCharge(
        editingCustomer.deliveryCharge !== undefined && editingCustomer.deliveryCharge > 0
          ? String(editingCustomer.deliveryCharge)
          : ''
      );
      const payment = resolveCustomerPayment(editingCustomer);
      setPaidAmount(
        payment.paidAmount > 0 || editingCustomer.paidAmount !== undefined
          ? String(payment.paidAmount)
          : ''
      );
      setDueAmount(
        payment.dueAmount > 0 || editingCustomer.dueAmount !== undefined
          ? String(payment.dueAmount)
          : ''
      );
      setBookedDate(editingCustomer.bookedDate || '');
      setOrderDetails(editingCustomer.orderDetails || '');
      setOrderStatus(editingCustomer.orderStatus || 'pending');
      setNotes(editingCustomer.notes);
    } else {
      setSerialNumber(String(Math.max(1, nextSerialNumber)));
      setOrderDate(getTodayDhakaDate());
      setName('');
      setPhone('');
      setNumberOption('Call / Phone');
      setEmail('');
      setDistrict('Dhaka');
      setZone('');
      setArea('');
      setAddress('');
      setItemType('parcel');
      setStoreName('');
      setMerchantOrderId('');
      setItemWeight('0.5');
      setProductRows([createEmptyProductDraft(1)]);
      setDeliveryCharge('');
      setPaidAmount('');
      setDueAmount('');
      setBookedDate('');
      setOrderDetails('');
      setOrderStatus('pending');
      setNotes('');
    }
  }, [open, editingCustomer, nextSerialNumber]);

  const computedTotalQty = useMemo(
    () => productRows.reduce((sum, r) => sum + Math.max(0, Number(r.quantity) || 0), 0),
    [productRows]
  );
  const computedProductSubtotal = useMemo(
    () => computeSubtotalFromDrafts(productRows),
    [productRows]
  );
  const numericDeliveryCharge = Math.max(0, Number(deliveryCharge) || 0);
  const computedOrderTotal =
    Math.round((computedProductSubtotal + numericDeliveryCharge) * 100) / 100;
  const effectiveBillTotal =
    computedOrderTotal > 0 ? computedOrderTotal : Math.max(0, editingCustomer?.totalSpent || 0);

  const syncPaymentForOrderTotal = (
    nextTotal: number,
    nextStatus: CustomerOrderStatus,
    currentPaidStr: string
  ) => {
    const bill = nextTotal > 0 ? nextTotal : Math.max(0, editingCustomer?.totalSpent || 0);
    if (nextStatus === 'received') {
      setPaidAmount(bill > 0 ? String(bill) : '0');
      setDueAmount('0');
      return;
    }
    if (nextStatus === 'due') {
      const parsedPaid = Math.max(0, Number(currentPaidStr) || 0);
      const clampedPaid =
        bill > 0 ? Math.min(bill, Math.round(parsedPaid * 100) / 100) : parsedPaid;
      const nextDue = Math.max(0, Math.round((bill - clampedPaid) * 100) / 100);
      setPaidAmount(String(clampedPaid));
      setDueAmount(String(nextDue));
      return;
    }
    if (currentPaidStr !== '' && Number(currentPaidStr) > 0) {
      const clampedPaid =
        bill > 0
          ? Math.min(bill, Math.round(Number(currentPaidStr) * 100) / 100)
          : Math.round(Number(currentPaidStr) * 100) / 100;
      setPaidAmount(String(clampedPaid));
      setDueAmount(String(Math.max(0, Math.round((bill - clampedPaid) * 100) / 100)));
    }
  };

  const handleProductRowUpdate = (
    rowId: string,
    patch: Partial<OrderProductDraft>,
    recalculateTotals = false
  ) => {
    const nextRows = productRows.map((row) =>
      row.id === rowId ? { ...row, ...patch } : row
    );
    setProductRows(nextRows);
    if (recalculateTotals) {
      const nextTotal =
        Math.round((computeSubtotalFromDrafts(nextRows) + numericDeliveryCharge) * 100) / 100;
      syncPaymentForOrderTotal(nextTotal, orderStatus, paidAmount);
    }
  };

  const handleRowInventoryPick = (rowId: string, productId: string) => {
    if (!productId) return;
    const picked = businessProducts.find((p) => p.id === productId);
    if (!picked) return;
    const priceInBdt = convertToBdt(
      picked.sellingPrice,
      picked.currency,
      settings?.usdToBdtRate || 120
    );
    const nextPriceStr = String(Math.round(priceInBdt * 100) / 100);
    const currentRow = productRows.find((r) => r.id === rowId);
    const nextQtyStr =
      !currentRow?.quantity || Number(currentRow.quantity) <= 0 ? '1' : currentRow.quantity;
    handleProductRowUpdate(
      rowId,
      {
        productName: picked.name,
        unitPrice: nextPriceStr,
        quantity: nextQtyStr,
      },
      true
    );
  };

  const handleAddProductRow = () => {
    setProductRows((prev) => [...prev, createEmptyProductDraft(prev.length + 1)]);
  };

  const handleRemoveProductRow = (rowId: string) => {
    if (productRows.length <= 1) return;
    const nextRows = productRows.filter((r) => r.id !== rowId);
    setProductRows(nextRows);
    const nextTotal =
      Math.round((computeSubtotalFromDrafts(nextRows) + numericDeliveryCharge) * 100) / 100;
    syncPaymentForOrderTotal(nextTotal, orderStatus, paidAmount);
  };

  const handleDeliveryChargeChange = (val: string) => {
    setDeliveryCharge(val);
    const nextTotal =
      Math.round((computedProductSubtotal + Math.max(0, Number(val) || 0)) * 100) / 100;
    syncPaymentForOrderTotal(nextTotal, orderStatus, paidAmount);
  };

  const handleOrderStatusChange = (nextStatus: CustomerOrderStatus) => {
    setOrderStatus(nextStatus);
    if (nextStatus === 'booked' && !bookedDate) {
      setBookedDate(getTodayDhakaDate());
    } else if (nextStatus === 'received') {
      setPaidAmount(effectiveBillTotal > 0 ? String(effectiveBillTotal) : '0');
      setDueAmount('0');
    } else if (nextStatus === 'due') {
      const currentPaidNum = Math.max(0, Number(paidAmount) || 0);
      const keepPartial = currentPaidNum > 0 && currentPaidNum < effectiveBillTotal;
      const nextPaid = keepPartial ? Math.round(currentPaidNum * 100) / 100 : 0;
      const nextDue = Math.max(0, Math.round((effectiveBillTotal - nextPaid) * 100) / 100);
      setPaidAmount(String(nextPaid));
      setDueAmount(String(nextDue));
    } else if (nextStatus === 'rejected' || nextStatus === 'no_call') {
      setDueAmount('0');
    }
  };

  const handleQuickPaymentPreset = (preset: 'full_paid' | 'partial' | 'full_due') => {
    if (preset === 'full_paid') {
      setPaidAmount(effectiveBillTotal > 0 ? String(effectiveBillTotal) : '0');
      setDueAmount('0');
      setOrderStatus('received');
    } else if (preset === 'full_due') {
      setPaidAmount('0');
      setDueAmount(effectiveBillTotal > 0 ? String(effectiveBillTotal) : '0');
      setOrderStatus('due');
    } else {
      const currentPaidNum = Number(paidAmount);
      const isAlreadyPartial =
        !Number.isNaN(currentPaidNum) && currentPaidNum > 0 && currentPaidNum < effectiveBillTotal;
      if (!isAlreadyPartial) {
        setPaidAmount('');
        setDueAmount(effectiveBillTotal > 0 ? String(effectiveBillTotal) : '0');
      }
      setOrderStatus('due');
    }
  };

  const handlePaidAmountChange = (val: string) => {
    setPaidAmount(val);
    if (val.trim() === '') {
      if (effectiveBillTotal > 0) {
        setDueAmount(String(effectiveBillTotal));
        setOrderStatus('due');
      } else {
        setDueAmount('');
      }
      return;
    }
    const parsedPaid = Number(val);
    if (Number.isNaN(parsedPaid) || parsedPaid < 0) return;
    if (effectiveBillTotal > 0) {
      const clampedPaid = Math.min(effectiveBillTotal, Math.round(parsedPaid * 100) / 100);
      const nextDue = Math.max(0, Math.round((effectiveBillTotal - clampedPaid) * 100) / 100);
      setDueAmount(String(nextDue));
      setOrderStatus(nextDue <= 0.001 ? 'received' : 'due');
    }
  };

  const handleDueAmountChange = (val: string) => {
    setDueAmount(val);
    if (val.trim() === '') {
      if (effectiveBillTotal > 0) {
        setPaidAmount(String(effectiveBillTotal));
        setOrderStatus('received');
      } else {
        setPaidAmount('');
      }
      return;
    }
    const parsedDue = Number(val);
    if (Number.isNaN(parsedDue) || parsedDue < 0) return;
    if (effectiveBillTotal > 0) {
      const clampedDue = Math.min(effectiveBillTotal, Math.round(parsedDue * 100) / 100);
      const nextPaid = Math.max(0, Math.round((effectiveBillTotal - clampedDue) * 100) / 100);
      setPaidAmount(String(nextPaid));
      setOrderStatus(clampedDue <= 0.001 ? 'received' : 'due');
    } else if (parsedDue > 0) {
      setOrderStatus('due');
    }
  };

  const saveCustomerRecord = async (sendToPathao: boolean) => {
    setErrorMsg(null);

    const normalizedItems = productRows
      .map((row) => ({
        id: row.id,
        productName: row.productName.trim(),
        productSize: row.productSize.trim(),
        quantity: Math.max(0, Number(row.quantity) || 0),
        unitPrice: Math.max(0, Number(row.unitPrice) || 0),
      }))
      .filter(
        (row) => row.productName !== '' || row.productSize !== '' || row.unitPrice > 0
      );

    const totalItemQty = normalizedItems.reduce((sum, it) => sum + it.quantity, 0);
    const itemsSubtotal = computeSubtotalFromDrafts(
      normalizedItems.map((it) => ({
        id: it.id || '',
        productName: it.productName,
        productSize: it.productSize,
        quantity: String(it.quantity),
        unitPrice: String(it.unitPrice),
      }))
    );
    const aggregateProductName = normalizedItems
      .map((it) => it.productName)
      .filter(Boolean)
      .join(', ')
      .slice(0, 160);
    const aggregateProductSize = normalizedItems
      .map((it) => it.productSize)
      .filter(Boolean)
      .join(', ')
      .slice(0, 40);
    const aggregateUnitPrice =
      normalizedItems.length === 1
        ? normalizedItems[0].unitPrice
        : totalItemQty > 0
        ? Math.round((itemsSubtotal / totalItemQty) * 100) / 100
        : normalizedItems[0]?.unitPrice || 0;

    const parsed = customerSchema.safeParse({
      serialNumber: serialNumber === '' ? Math.max(1, nextSerialNumber) : serialNumber,
      orderDate: orderDate || getTodayDhakaDate(),
      name,
      phone,
      numberOption,
      email,
      district,
      zone,
      area,
      address,
      itemType,
      storeName,
      merchantOrderId,
      itemWeight: itemWeight === '' ? 0.5 : itemWeight,
      productName: aggregateProductName,
      productSize: aggregateProductSize,
      quantity: normalizedItems.length > 0 ? totalItemQty : 1,
      unitPrice: aggregateUnitPrice,
      items: normalizedItems,
      deliveryCharge: deliveryCharge === '' ? 0 : deliveryCharge,
      paidAmount: paidAmount === '' ? 0 : paidAmount,
      dueAmount: dueAmount === '' ? 0 : dueAmount,
      bookedDate: orderStatus === 'booked' ? bookedDate || getTodayDhakaDate() : bookedDate,
      orderDetails,
      orderStatus,
      notes,
    });

    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message || 'Please check customer details.');
      return;
    }

    setSaving(true);
    try {
      const targetBusinessId = editingCustomer ? editingCustomer.businessId : activeBusinessId;
      const savedId = await dbService.saveCustomer(
        user,
        parsed.data,
        editingCustomer || undefined,
        targetBusinessId,
        editingCustomer ? recordAsNewOrder : undefined
      );

      if (sendToPathao && onSavedAndSendPathao) {
        const orderAmount =
          Math.round((itemsSubtotal + (parsed.data.deliveryCharge || 0)) * 100) / 100;
        const customerSnapshot: Customer = {
          id: savedId,
          userId: user.uid,
          businessId: targetBusinessId || '',
          serialNumber: parsed.data.serialNumber,
          orderDate: parsed.data.orderDate || getTodayDhakaDate(),
          name: parsed.data.name,
          phone: parsed.data.phone,
          numberOption: parsed.data.numberOption,
          email: parsed.data.email,
          address: parsed.data.address,
          district: parsed.data.district,
          zone: parsed.data.zone,
          area: parsed.data.area,
          itemType: parsed.data.itemType,
          storeName: parsed.data.storeName,
          merchantOrderId: parsed.data.merchantOrderId,
          itemWeight: parsed.data.itemWeight,
          productName: parsed.data.productName,
          productSize: parsed.data.productSize,
          quantity: parsed.data.quantity,
          unitPrice: parsed.data.unitPrice,
          items: parsed.data.items,
          deliveryCharge: parsed.data.deliveryCharge,
          paidAmount: parsed.data.paidAmount,
          dueAmount: parsed.data.dueAmount,
          bookedDate: parsed.data.bookedDate,
          orderDetails: parsed.data.orderDetails,
          orderStatus: parsed.data.orderStatus,
          notes: parsed.data.notes,
          totalOrders: editingCustomer ? editingCustomer.totalOrders || 1 : 1,
          totalSpent: orderAmount > 0 ? orderAmount : editingCustomer?.totalSpent || 0,
          lastOrderDate: parsed.data.orderDate || editingCustomer?.lastOrderDate || '',
        };
        onClose();
        onSavedAndSendPathao(customerSnapshot);
      } else {
        onClose();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save customer.');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveCustomerRecord(false);
  };

  const previewPaid = Math.max(0, Number(paidAmount) || 0);
  const previewDue = Math.max(0, Number(dueAmount) || 0);
  const isFullPaidSelected =
    orderStatus === 'received' ||
    (effectiveBillTotal > 0 && previewDue <= 0.001 && previewPaid > 0.001);
  const isFullDueSelected =
    orderStatus === 'due' && previewPaid <= 0.001 && (previewDue > 0 || effectiveBillTotal > 0);
  const isPartialSelected = previewDue > 0.001 && previewPaid > 0.001;
  const hasAnyProductText = productRows.some((r) => r.productName.trim().length > 0);

  return (
    <Modal
      open={open}
      onClose={onClose}
      fullScreen
      title={editingCustomer ? 'Edit Customer & Order' : 'Add Customer & Order'}
      subtitle="Save customer contact, location, and one or multiple products with individual size, qty & Tk price."
    >
      <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col overflow-hidden">
        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-4 sm:p-6 lg:p-8">
          <div className="w-full max-w-[1600px] mx-auto space-y-5">
            {errorMsg && (
              <div className="border border-red-500/30 bg-red-500/10 rounded-lg p-3 text-xs text-red-300">
                {errorMsg}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
              {/* Column 1: Serial, Date, Customer & Delivery Address */}
              <section className="lg:col-span-4 rounded-xl bg-[#18181b]/60 border border-[#27272a] p-4 sm:p-5 space-y-4 min-w-0">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 p-3 rounded-xl bg-[#09090b] border border-[#27272a]">
                  <Input
                    label={t.customers.serialNoLabel}
                    type="number"
                    required
                    min="1"
                    max="9999999"
                    step="1"
                    value={serialNumber}
                    onChange={(e) => setSerialNumber(e.target.value)}
                    placeholder="1"
                    className="font-mono"
                  />
                  <Input
                    label={t.customers.orderDateLabel}
                    type="date"
                    required
                    value={orderDate}
                    onChange={(e) => setOrderDate(e.target.value)}
                    className="font-mono"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <Input
                    label="Customer Full Name *"
                    required
                    maxLength={140}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Nusrat Jahan"
                  />
                  <Input
                    label="Phone Number *"
                    required
                    maxLength={20}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+88017XXXXXXXX or 017XXXXXXXX"
                    className="font-mono"
                  />
                  <Select
                    label={t.customers.numberOptionLabel}
                    value={numberOption}
                    onChange={(e) => setNumberOption(e.target.value as CustomerNumberOption)}
                  >
                    {CUSTOMER_NUMBER_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </Select>
                  <Select
                    label={t.customers.locationDistrictLabel}
                    value={district}
                    onChange={(e) => setDistrict(e.target.value)}
                  >
                    {BD_DISTRICTS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </Select>
                  <Input
                    label={t.customers.zoneLabel}
                    maxLength={80}
                    value={zone}
                    onChange={(e) => setZone(e.target.value)}
                    placeholder="e.g. Uttara, Mirpur, Dhanmondi"
                  />
                  <Input
                    label={t.customers.areaLabel}
                    maxLength={80}
                    value={area}
                    onChange={(e) => setArea(e.target.value)}
                    placeholder="e.g. Sector 6"
                  />
                </div>

                <Input
                  label={t.customers.locationAddressLabel}
                  maxLength={240}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="e.g. H-1,R-1,S-6, Uttara"
                />

                <Input
                  label="Email Address (Optional)"
                  type="email"
                  maxLength={140}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="optional@email.com"
                />
              </section>

              {/* Column 2: Multi-Product Items, Weight & Delivery Charge */}
              <section className="lg:col-span-4 rounded-xl bg-[#18181b]/60 border border-[#27272a] p-4 sm:p-5 space-y-4 min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#27272a]">
                  <h3 className="text-xs font-semibold text-[#4ade80] tracking-wide">
                    {t.customers.orderSectionTitle}
                  </h3>
                  {computedOrderTotal > 0 && (
                    <span className="text-xs font-mono tabular-nums text-zinc-200 break-words">
                      {computedProductSubtotal > 0 && numericDeliveryCharge > 0 ? (
                        <>
                          <span className="text-zinc-400">
                            {formatMoney(computedProductSubtotal, 'BDT')} +{' '}
                            {formatMoney(numericDeliveryCharge, 'BDT')} ={' '}
                          </span>
                          <strong className="text-[#4ade80]">
                            {formatMoney(computedOrderTotal, 'BDT')}
                          </strong>
                        </>
                      ) : (
                        <>
                          {t.customers.orderTotalLabel}:{' '}
                          <strong className="text-[#4ade80]">
                            {formatMoney(computedOrderTotal, 'BDT')}
                          </strong>
                        </>
                      )}
                    </span>
                  )}
                </div>

                {/* Dynamic Multi-Product List */}
                <div className="space-y-3">
                  {productRows.map((row, idx) => {
                    const lineQty = Math.max(0, Number(row.quantity) || 0);
                    const lineUnit = Math.max(0, Number(row.unitPrice) || 0);
                    const lineTotal = Math.round(lineQty * lineUnit * 100) / 100;

                    return (
                      <div
                        key={row.id}
                        className="p-3 rounded-xl bg-[#09090b] border border-[#27272a] space-y-3 min-w-0"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold font-mono text-[#4ade80]">
                            {t.customers.productRowPrefix} #{idx + 1}
                          </span>
                          <div className="flex items-center gap-2">
                            {lineTotal > 0 && (
                              <span className="text-[11px] font-mono tabular-nums text-zinc-300">
                                {formatMoney(lineTotal, 'BDT')}
                              </span>
                            )}
                            {productRows.length > 1 && (
                              <button
                                type="button"
                                onClick={() => handleRemoveProductRow(row.id)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-red-400 hover:text-red-300 bg-red-500/10 border border-red-500/20 rounded-md cursor-pointer"
                                title={t.customers.removeProductRow}
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>{t.customers.removeProductRow}</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {businessProducts.length > 0 && (
                          <Select
                            label={t.customers.quickPickProduct}
                            value=""
                            onChange={(e) => handleRowInventoryPick(row.id, e.target.value)}
                          >
                            <option value="">{t.customers.selectFromInventory}</option>
                            {businessProducts.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name} ({p.sku}) — {formatMoney(p.sellingPrice, p.currency)}
                              </option>
                            ))}
                          </Select>
                        )}

                        <Input
                          label={t.customers.productNameLabel}
                          maxLength={160}
                          value={row.productName}
                          onChange={(e) =>
                            handleProductRowUpdate(row.id, { productName: e.target.value })
                          }
                          placeholder="e.g. Premium Cotton Panjabi"
                        />

                        <div className="space-y-1.5">
                          <Input
                            label={t.customers.productSizeLabel}
                            maxLength={40}
                            value={row.productSize}
                            onChange={(e) =>
                              handleProductRowUpdate(row.id, { productSize: e.target.value })
                            }
                            placeholder="e.g. L, XL, 42, Free Size"
                          />
                          <div className="flex flex-wrap gap-1.5">
                            {PRODUCT_SIZE_PRESETS.map((sz) => {
                              const active =
                                row.productSize.trim().toLowerCase() === sz.toLowerCase();
                              return (
                                <button
                                  key={sz}
                                  type="button"
                                  onClick={() =>
                                    handleProductRowUpdate(row.id, {
                                      productSize: active ? '' : sz,
                                    })
                                  }
                                  className={`px-2 py-1 min-h-[32px] sm:min-h-0 text-[11px] font-medium rounded-md border transition-colors cursor-pointer ${
                                    active
                                      ? 'bg-[#22c55e] text-zinc-950 border-[#22c55e] font-semibold'
                                      : 'bg-[#121214] text-zinc-300 border-[#27272a] hover:border-zinc-500'
                                  }`}
                                >
                                  {sz}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <Input
                            label={t.customers.quantityLabel}
                            type="number"
                            min="0"
                            step="1"
                            value={row.quantity}
                            onChange={(e) =>
                              handleProductRowUpdate(
                                row.id,
                                { quantity: e.target.value },
                                true
                              )
                            }
                            placeholder="1"
                            className="font-mono"
                          />
                          <Input
                            label={t.customers.tkPerProductLabel}
                            type="number"
                            min="0"
                            step="0.01"
                            value={row.unitPrice}
                            onChange={(e) =>
                              handleProductRowUpdate(
                                row.id,
                                { unitPrice: e.target.value },
                                true
                              )
                            }
                            placeholder="e.g. 1000"
                            className="font-mono"
                          />
                        </div>
                      </div>
                    );
                  })}

                  <button
                    type="button"
                    onClick={handleAddProductRow}
                    className="w-full py-2.5 px-3 rounded-xl border border-dashed border-[#22c55e]/50 bg-[#22c55e]/5 hover:bg-[#22c55e]/10 text-xs font-semibold text-[#4ade80] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Plus className="w-4 h-4 shrink-0" />
                    <span>{t.customers.addProductRow}</span>
                  </button>

                  {productRows.length > 1 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#09090b] border border-[#27272a] text-xs font-mono tabular-nums">
                      <span className="text-zinc-400">
                        {t.customers.totalQtyWord}: <strong className="text-zinc-100">{computedTotalQty}</strong>
                      </span>
                      <span className="text-zinc-400">
                        {t.customers.productsSubtotal}:{' '}
                        <strong className="text-[#4ade80]">
                          {formatMoney(computedProductSubtotal, 'BDT')}
                        </strong>
                      </span>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1">
                  <Select
                    label={t.customers.itemTypeLabel}
                    value={itemType}
                    onChange={(e) =>
                      setItemType(e.target.value === 'document' ? 'document' : 'parcel')
                    }
                  >
                    <option value="parcel">{t.customers.parcelOption}</option>
                    <option value="document">{t.customers.documentOption}</option>
                  </Select>
                  <Input
                    label={t.customers.itemWeightLabel}
                    type="number"
                    min="0.1"
                    max="500"
                    step="0.1"
                    value={itemWeight}
                    onChange={(e) => setItemWeight(e.target.value)}
                    placeholder="0.5"
                    className="font-mono"
                  />
                </div>

                <div className="space-y-2">
                  <Input
                    label={t.customers.deliveryChargeLabel}
                    type="number"
                    min="0"
                    step="1"
                    value={deliveryCharge}
                    onChange={(e) => handleDeliveryChargeChange(e.target.value)}
                    placeholder="e.g. 70 (Inside Dhaka) or 130 (Outside Dhaka)"
                    className="font-mono"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {[0, 60, 70, 80, 120, 130, 150].map((fee) => {
                      const active =
                        fee === 0 ? deliveryCharge === '0' : Number(deliveryCharge) === fee;
                      return (
                        <button
                          key={fee}
                          type="button"
                          onClick={() => handleDeliveryChargeChange(String(fee))}
                          className={`px-2.5 py-1 min-h-[34px] sm:min-h-0 text-[11px] font-mono font-medium rounded-md border transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#22c55e] text-zinc-950 border-[#22c55e] font-semibold'
                              : 'bg-[#09090b] text-zinc-300 border-[#27272a] hover:border-zinc-500'
                          }`}
                        >
                          {fee === 0 ? '৳0 (Free)' : `৳${fee}`}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </section>

              {/* Column 3: Payment Details, Order Status, Booked Date & Notes */}
              <section className="lg:col-span-4 rounded-xl bg-[#18181b]/60 border border-[#27272a] p-4 sm:p-5 space-y-4 min-w-0">
                {/* Paid Tk & Due Tk Payment Details */}
                <div className="p-3.5 rounded-xl bg-[#09090b] border border-[#27272a] space-y-3 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-zinc-200">
                      {t.customers.paymentDetailsTitle}
                    </span>
                    {effectiveBillTotal > 0 && (
                      <span className="text-[11px] font-mono tabular-nums text-zinc-400">
                        {t.customers.orderTotalLabel}:{' '}
                        <strong className="text-zinc-100">
                          {formatMoney(effectiveBillTotal, 'BDT')}
                        </strong>
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => handleQuickPaymentPreset('full_paid')}
                      className={`px-2.5 py-2 min-h-[38px] text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                        isFullPaidSelected
                          ? 'bg-[#22c55e]/15 border-[#22c55e] text-[#4ade80]'
                          : 'bg-[#121214] border-[#27272a] text-zinc-300 hover:border-zinc-500'
                      }`}
                    >
                      {t.customers.fullPaidBtn}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleQuickPaymentPreset('partial')}
                      className={`px-2.5 py-2 min-h-[38px] text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                        isPartialSelected
                          ? 'bg-amber-500/15 border-amber-500 text-amber-300'
                          : 'bg-[#121214] border-[#27272a] text-zinc-300 hover:border-zinc-500'
                      }`}
                    >
                      {t.customers.partialPaidBtn}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleQuickPaymentPreset('full_due')}
                      className={`px-2.5 py-2 min-h-[38px] text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                        isFullDueSelected
                          ? 'bg-red-500/15 border-red-500 text-red-400'
                          : 'bg-[#121214] border-[#27272a] text-zinc-300 hover:border-zinc-500'
                      }`}
                    >
                      {t.customers.fullDueBtn}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Input
                      label={t.customers.paidTkLabel}
                      type="number"
                      min="0"
                      step="0.01"
                      value={paidAmount}
                      onChange={(e) => handlePaidAmountChange(e.target.value)}
                      placeholder="0"
                      className="font-mono"
                    />
                    <Input
                      label={t.customers.dueTkLabel}
                      type="number"
                      min="0"
                      step="0.01"
                      value={dueAmount}
                      onChange={(e) => handleDueAmountChange(e.target.value)}
                      placeholder="0"
                      className="font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <Input
                    label={t.customers.storeNameLabel}
                    maxLength={120}
                    value={storeName}
                    onChange={(e) => setStoreName(e.target.value)}
                    placeholder="Pathao StoreName (optional)"
                  />
                  <Input
                    label={t.customers.merchantOrderIdLabel}
                    maxLength={64}
                    value={merchantOrderId}
                    onChange={(e) => setMerchantOrderId(e.target.value)}
                    placeholder="Optional order reference"
                    className="font-mono"
                  />
                </div>

                <Select
                  label={t.customers.orderStatusLabel}
                  value={orderStatus}
                  onChange={(e) => handleOrderStatusChange(e.target.value as CustomerOrderStatus)}
                >
                  <option value="pending">{t.customers.statusPending}</option>
                  <option value="booked">{t.customers.statusBooked}</option>
                  <option value="received">{t.customers.statusReceived}</option>
                  <option value="due">{t.customers.statusDue}</option>
                  <option value="rejected">{t.customers.statusRejected}</option>
                  <option value="no_call">{t.customers.statusNoCall}</option>
                </Select>

                {orderStatus === 'booked' && (
                  <div className="p-3 rounded-xl bg-sky-500/10 border border-sky-500/30">
                    <Input
                      label={t.customers.bookedDateLabel}
                      type="date"
                      required
                      value={bookedDate || getTodayDhakaDate()}
                      onChange={(e) => setBookedDate(e.target.value)}
                      className="font-mono"
                    />
                  </div>
                )}

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-zinc-300">
                    {t.customers.orderDetailsLabel}
                  </label>
                  <textarea
                    rows={2}
                    maxLength={500}
                    value={orderDetails}
                    onChange={(e) => setOrderDetails(e.target.value)}
                    placeholder="Color, courier note, advance paid, or special order details..."
                    className="w-full min-w-0 px-3 py-2 text-base sm:text-sm bg-[#09090b] text-zinc-100 border border-[#27272a] rounded-lg placeholder:text-zinc-500 focus:outline-none focus:border-[#22c55e] focus:ring-1 focus:ring-[#22c55e]"
                  />
                </div>

                {editingCustomer && (hasAnyProductText || computedOrderTotal > 0) && (
                  <label className="flex items-start gap-2.5 text-xs text-zinc-300 cursor-pointer select-none pt-1">
                    <input
                      type="checkbox"
                      checked={recordAsNewOrder}
                      onChange={(e) => setRecordAsNewOrder(e.target.checked)}
                      className="mt-0.5 w-4 h-4 rounded border-[#27272a] bg-[#09090b] accent-[#22c55e] shrink-0"
                    />
                    <span>{t.customers.recordNewOrderLabel}</span>
                  </label>
                )}

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-zinc-300">
                    {t.customers.specialInstructionLabel}
                  </label>
                  <textarea
                    rows={2}
                    maxLength={1000}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="SpecialInstruction / preferred courier or delivery notes..."
                    className="w-full min-w-0 px-3 py-2 text-base sm:text-sm bg-[#09090b] text-zinc-100 border border-[#27272a] rounded-lg placeholder:text-zinc-500 focus:outline-none focus:border-[#22c55e] focus:ring-1 focus:ring-[#22c55e]"
                  />
                </div>
              </section>
            </div>
          </div>
        </div>

        {/* Sticky Footer Bar */}
        <div className="shrink-0 px-4 py-3 sm:px-6 sm:py-4 border-t border-[#27272a] bg-[#121214] flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2.5 sm:gap-3">
          <Button
            type="button"
            variant="ghost"
            className="w-full sm:w-auto min-h-[44px] sm:min-h-0"
            onClick={onClose}
            disabled={saving}
          >
            Cancel
          </Button>
          {onSavedAndSendPathao && (
            <Button
              type="button"
              variant="secondary"
              className="w-full sm:w-auto min-h-[44px] sm:min-h-0 whitespace-normal text-center"
              disabled={saving}
              onClick={() => void saveCustomerRecord(true)}
            >
              <Truck className="w-4 h-4 text-[#4ade80] shrink-0" />
              <span>{t.customers.saveAndSendPathaoBtn}</span>
            </Button>
          )}
          <Button
            type="submit"
            className="w-full sm:w-auto min-h-[44px] sm:min-h-0"
            disabled={saving}
          >
            {saving ? 'Saving...' : editingCustomer ? 'Update Customer' : 'Save Customer'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
