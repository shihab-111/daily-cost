import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { commitOfflineSafe, db, handleFirestoreError, OperationType } from '../firebase/client';
import { Customer, CustomerOrderStatus } from '../../types';
import { CustomerFormValues } from '../validators/schemas';
import { generateSafeId, getTodayDhakaDate, resolveCustomerPayment } from '../utils';
import { logActivity } from './activityService';

export function subscribeCustomers(
  user: User,
  onData: (customers: Customer[]) => void,
  onError: (err: Error) => void
): () => void {
  const path = 'customers';
  const q = query(collection(db, path), where('userId', '==', user.uid));

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<Customer, 'id'>),
        }))
        .sort((a, b) => {
          const sa = a.serialNumber && a.serialNumber > 0 ? a.serialNumber : Number.MAX_SAFE_INTEGER;
          const sb = b.serialNumber && b.serialNumber > 0 ? b.serialNumber : Number.MAX_SAFE_INTEGER;
          if (sa !== sb) return sa - sb;
          const ta = a.createdAt?.toMillis?.() ?? 0;
          const tb = b.createdAt?.toMillis?.() ?? 0;
          if (ta !== tb) return ta - tb;
          return a.name.localeCompare(b.name);
        });
      onData(list);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (e) {
        onError(e instanceof Error ? e : new Error(String(e)));
      }
    }
  );
}

export async function saveCustomer(
  user: User,
  values: CustomerFormValues,
  existing?: Customer,
  businessId?: string,
  recordOrder?: boolean
): Promise<string> {
  const customerId = existing ? existing.id : generateSafeId('cst');
  const path = `customers/${customerId}`;

  const resolvedBusinessId = (
    businessId !== undefined ? businessId : existing?.businessId || ''
  ).slice(0, 128);

  const quantity = Math.max(0, Math.min(99999, Number(values.quantity) || 0));
  const unitPrice = Math.max(0, Math.min(999999999, Number(values.unitPrice) || 0));
  const deliveryCharge = Math.max(0, Math.min(999999999, Number(values.deliveryCharge) || 0));
  const productSubtotal = Math.round(quantity * unitPrice * 100) / 100;
  const orderAmount = Math.round((productSubtotal + deliveryCharge) * 100) / 100;
  const hasOrderInfo = Boolean(values.productName.trim() || productSubtotal > 0 || deliveryCharge > 0);
  const shouldIncrementOrder = existing ? Boolean(recordOrder && hasOrderInfo) : hasOrderInfo;

  const serialNumber = Math.max(
    1,
    Math.min(9999999, Math.round(Number(values.serialNumber) || existing?.serialNumber || 1))
  );
  const resolvedOrderDate =
    (values.orderDate || '').trim().slice(0, 10) ||
    existing?.orderDate ||
    existing?.lastOrderDate ||
    getTodayDhakaDate();

  const baseOrders = existing ? existing.totalOrders || 0 : 0;
  const baseSpent = existing ? existing.totalSpent || 0 : 0;
  const nextOrders = shouldIncrementOrder ? Math.min(999999, baseOrders + 1) : baseOrders;
  const nextSpent = shouldIncrementOrder
    ? Math.min(999999999, Math.round((baseSpent + orderAmount) * 100) / 100)
    : baseSpent;
  const nextLastOrderDate = shouldIncrementOrder
    ? resolvedOrderDate
    : existing
    ? existing.lastOrderDate || resolvedOrderDate
    : resolvedOrderDate;

  const itemWeight = Math.max(
    0.1,
    Math.min(500, Math.round((Number(values.itemWeight) || 0.5) * 100) / 100)
  );

  let paidAmount = Math.max(
    0,
    Math.min(999999999, Math.round((Number(values.paidAmount) || 0) * 100) / 100)
  );
  let dueAmount = Math.max(
    0,
    Math.min(999999999, Math.round((Number(values.dueAmount) || 0) * 100) / 100)
  );
  const referenceTotal = orderAmount > 0 ? orderAmount : nextSpent;

  if (values.orderStatus === 'received' && paidAmount === 0 && dueAmount === 0 && referenceTotal > 0) {
    paidAmount = referenceTotal;
    dueAmount = 0;
  } else if (values.orderStatus === 'due' && paidAmount === 0 && dueAmount === 0 && referenceTotal > 0) {
    paidAmount = 0;
    dueAmount = referenceTotal;
  }

  const resolvedBookedDate =
    values.orderStatus === 'booked'
      ? (values.bookedDate || '').trim().slice(0, 10) ||
        existing?.bookedDate ||
        getTodayDhakaDate()
      : (values.bookedDate || '').trim().slice(0, 10);

  const payloadBase = {
    businessId: resolvedBusinessId,
    serialNumber,
    orderDate: resolvedOrderDate,
    bookedDate: resolvedBookedDate,
    name: values.name.trim().slice(0, 140),
    phone: values.phone.trim().slice(0, 20),
    numberOption: values.numberOption,
    email: values.email.trim().slice(0, 140),
    address: values.address.trim().slice(0, 240),
    district: values.district.trim().slice(0, 80) || 'Dhaka',
    zone: (values.zone || '').trim().slice(0, 80),
    area: (values.area || '').trim().slice(0, 80),
    itemType: values.itemType === 'document' ? ('document' as const) : ('parcel' as const),
    storeName: (values.storeName || '').trim().slice(0, 120),
    merchantOrderId: (values.merchantOrderId || '').trim().slice(0, 64),
    itemWeight,
    productName: values.productName.trim().slice(0, 160),
    productSize: values.productSize.trim().slice(0, 40),
    quantity,
    unitPrice,
    deliveryCharge,
    paidAmount,
    dueAmount,
    orderDetails: values.orderDetails.trim().slice(0, 500),
    orderStatus: values.orderStatus || 'pending',
    notes: values.notes.trim().slice(0, 1000),
    totalOrders: nextOrders,
    totalSpent: nextSpent,
    lastOrderDate: nextLastOrderDate,
  };

  if (!existing) {
    await commitOfflineSafe(
      setDoc(doc(db, 'customers', customerId), {
        ...payloadBase,
        userId: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
      OperationType.CREATE,
      path
    );
  } else {
    await commitOfflineSafe(
      updateDoc(doc(db, 'customers', customerId), {
        ...payloadBase,
        updatedAt: serverTimestamp(),
      }),
      OperationType.UPDATE,
      path
    );
  }

  await logActivity(user, {
    mode: 'business',
    businessId: resolvedBusinessId,
    action: existing ? 'customer_updated' : 'customer_created',
    summary: `${existing ? 'Updated' : 'Added'} customer: ${payloadBase.name} (${payloadBase.phone})${
      payloadBase.productName ? ` · ${payloadBase.productName}` : ''
    }`,
    entityType: 'customer',
    entityId: customerId,
    amount: shouldIncrementOrder ? orderAmount : 0,
    currency: 'BDT',
  });

  return customerId;
}

export async function incrementCustomerOrderMetrics(
  customer: Customer,
  orderAmount: number,
  orderDate: string
): Promise<void> {
  const path = `customers/${customer.id}`;
  await commitOfflineSafe(
    updateDoc(doc(db, 'customers', customer.id), {
      totalOrders: Math.min(999999, (customer.totalOrders || 0) + 1),
      totalSpent: Math.min(
        999999999,
        Math.round(((customer.totalSpent || 0) + Math.max(0, orderAmount)) * 100) / 100
      ),
      lastOrderDate: orderDate.slice(0, 10),
      updatedAt: serverTimestamp(),
    }),
    OperationType.UPDATE,
    path
  );
}

export async function updateCustomerOrderStatus(
  user: User,
  customer: Customer,
  orderStatus: CustomerOrderStatus,
  bookedDate?: string
): Promise<void> {
  const path = `customers/${customer.id}`;
  const currentPayment = resolveCustomerPayment(customer);
  let nextPaid = currentPayment.paidAmount;
  let nextDue = currentPayment.dueAmount;

  if (orderStatus === 'received') {
    if (currentPayment.billTotal > 0) {
      nextPaid = currentPayment.billTotal;
      nextDue = 0;
    }
  } else if (orderStatus === 'due') {
    if (currentPayment.billTotal > 0) {
      if (customer.orderStatus === 'received' || nextDue <= 0.001) {
        nextPaid =
          nextPaid > 0 && nextPaid < currentPayment.billTotal ? nextPaid : 0;
        nextDue = Math.max(
          0,
          Math.round((currentPayment.billTotal - nextPaid) * 100) / 100
        );
      }
    }
  } else if (orderStatus === 'rejected' || orderStatus === 'no_call') {
    nextDue = 0;
  }

  const updateFields: Record<string, unknown> = {
    orderStatus,
    paidAmount: Math.max(0, Math.min(999999999, Math.round(nextPaid * 100) / 100)),
    dueAmount: Math.max(0, Math.min(999999999, Math.round(nextDue * 100) / 100)),
    updatedAt: serverTimestamp(),
  };

  if (orderStatus === 'booked') {
    updateFields.bookedDate =
      (bookedDate || customer.bookedDate || getTodayDhakaDate()).trim().slice(0, 10);
  }

  await commitOfflineSafe(
    updateDoc(doc(db, 'customers', customer.id), updateFields),
    OperationType.UPDATE,
    path
  );

  const statusLabel =
    orderStatus === 'booked'
      ? `Booked (${String(updateFields.bookedDate || '')})`
      : orderStatus === 'received'
      ? 'Paid'
      : orderStatus === 'due'
      ? 'Due'
      : orderStatus === 'rejected'
      ? 'Rejected / Not Received'
      : orderStatus === 'no_call'
      ? 'Not Received Call'
      : 'Pending';

  await logActivity(user, {
    mode: 'business',
    businessId: customer.businessId || '',
    action: 'customer_updated',
    summary: `Order status (${statusLabel}): ${customer.name} (${customer.phone})`,
    entityType: 'customer',
    entityId: customer.id,
    amount: 0,
    currency: 'BDT',
  });
}

export async function updateCustomerBookedDate(
  user: User,
  customer: Customer,
  bookedDate: string
): Promise<void> {
  const path = `customers/${customer.id}`;
  const cleanDate = bookedDate.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) return;

  await commitOfflineSafe(
    updateDoc(doc(db, 'customers', customer.id), {
      bookedDate: cleanDate,
      updatedAt: serverTimestamp(),
    }),
    OperationType.UPDATE,
    path
  );

  await logActivity(user, {
    mode: 'business',
    businessId: customer.businessId || '',
    action: 'customer_updated',
    summary: `Booked date (${cleanDate}): ${customer.name} (${customer.phone})`,
    entityType: 'customer',
    entityId: customer.id,
    amount: 0,
    currency: 'BDT',
  });
}

export async function updateCustomerPayment(
  user: User,
  customer: Customer,
  nextPaidAmount: number,
  nextDueAmount?: number
): Promise<void> {
  const path = `customers/${customer.id}`;
  const currentPayment = resolveCustomerPayment(customer);
  const clampedPaid = Math.max(
    0,
    Math.min(999999999, Math.round((Number(nextPaidAmount) || 0) * 100) / 100)
  );
  const billTotal = Math.max(currentPayment.billTotal, clampedPaid);
  const resolvedDue =
    nextDueAmount !== undefined
      ? Math.max(0, Math.min(999999999, Math.round((Number(nextDueAmount) || 0) * 100) / 100))
      : Math.max(0, Math.round((billTotal - clampedPaid) * 100) / 100);
  const nextStatus: CustomerOrderStatus = resolvedDue <= 0.001 ? 'received' : 'due';

  await commitOfflineSafe(
    updateDoc(doc(db, 'customers', customer.id), {
      paidAmount: clampedPaid,
      dueAmount: resolvedDue,
      orderStatus: nextStatus,
      updatedAt: serverTimestamp(),
    }),
    OperationType.UPDATE,
    path
  );

  const addedPaid = Math.max(
    0,
    Math.round((clampedPaid - currentPayment.paidAmount) * 100) / 100
  );

  await logActivity(user, {
    mode: 'business',
    businessId: customer.businessId || '',
    action: 'customer_updated',
    summary:
      resolvedDue <= 0.001
        ? `Customer paid full Tk: ${customer.name} (Paid ৳${clampedPaid})`
        : `Updated customer payment: ${customer.name} (Paid ৳${clampedPaid}, Due ৳${resolvedDue})`,
    entityType: 'customer',
    entityId: customer.id,
    amount: addedPaid,
    currency: 'BDT',
  });
}

export async function deleteCustomer(user: User, customer: Customer): Promise<void> {
  const path = `customers/${customer.id}`;
  await commitOfflineSafe(
    deleteDoc(doc(db, 'customers', customer.id)),
    OperationType.DELETE,
    path
  );

  await logActivity(user, {
    mode: 'business',
    businessId: customer.businessId || '',
    action: 'customer_deleted',
    summary: `Removed customer: ${customer.name} (${customer.phone})`,
    entityType: 'customer',
    entityId: customer.id,
    amount: 0,
    currency: 'BDT',
  });
}
