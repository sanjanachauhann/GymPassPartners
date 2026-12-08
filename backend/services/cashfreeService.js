import axios from "axios";
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({
  path: path.resolve(__dirname, "../.env"),
});

const CASHFREE_BASE_URL =
  process.env.CASHFREE_ENV === "PRODUCTION"
    ? "https://api.cashfree.com/pg"
    : "https://sandbox.cashfree.com/pg";

const getCashfreeHeaders = () => {
  const clientId = process.env.CASHFREE_CLIENT_ID;
  const clientSecret = process.env.CASHFREE_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    throw new Error("Cashfree credentials missing. Check backend/.env");
  }

  return {
    "Content-Type": "application/json",
    "x-client-id": clientId,
    "x-client-secret": clientSecret,
    "x-api-version": "2023-08-01",
  };
};

const vendorUrl = (vendorId) =>
  `${CASHFREE_BASE_URL}/easy-split/vendors/${encodeURIComponent(vendorId)}`;

const buildVendorBody = ({
  name,
  email,
  phoneNumber,
  panNumber,
  accountNumber,
  accountHolder,
  ifsc,
}) => ({
  status: "ACTIVE",
  name,
  email,
  phone: String(phoneNumber),
  verify_account: true,
  dashboard_access: false,
  schedule_option: 1,
  bank: {
    account_number: accountNumber,
    account_holder: accountHolder,
    ifsc,
  },
  kyc_details: {
    account_type: "Individual",
    business_type: "Travel and Hospitality",
    pan: panNumber,
  },
});

export const createOrder = async ({
  orderId,
  amount,
  customerName,
  customerEmail,
  customerPhone,
  customerId,
  orderSplits, // [{ vendor_id, amount }] - Easy Split: money routed to the vendor
  notifyUrl, // HTTPS server-to-server webhook URL for this order
}) => {
  const { data } = await axios.post(
    `${CASHFREE_BASE_URL}/orders`,
    {
      order_id: orderId,
      order_amount: Number(amount),
      order_currency: "INR",
      customer_details: {
        customer_id: String(customerId || customerPhone),
        customer_name: customerName,
        customer_email: customerEmail,
        customer_phone: String(customerPhone),
      },
      ...(orderSplits?.length && { order_splits: orderSplits }),
      ...(notifyUrl && { order_meta: { notify_url: notifyUrl } }),
    },
    { headers: getCashfreeHeaders() },
  );

  return data;
};

export const fetchOrder = async (orderId) => {
  const { data } = await axios.get(`${CASHFREE_BASE_URL}/orders/${orderId}`, {
    headers: getCashfreeHeaders(),
  });
  return data;
};

export const fetchVendor = async (vendorId) => {
  const { data } = await axios.get(vendorUrl(vendorId), {
    headers: getCashfreeHeaders(),
  });
  return data;
};

export const createVendor = async ({ vendorId, bank, ...rest }) => {
  const details = { ...rest, ...bank };

  const create = async (id) => {
    const { data } = await axios.post(
      `${CASHFREE_BASE_URL}/easy-split/vendors`,
      { vendor_id: id, ...buildVendorBody(details) },
      { headers: getCashfreeHeaders() },
    );
    return { ...data, vendor_id: id };
  };

  try {
    return await create(vendorId);
  } catch (error) {
    const message = error.response?.data?.message || "";
    if (!/already exist|deleted/i.test(message)) throw error;

    const existing = await fetchVendor(vendorId);
    if (existing.status !== "DELETED") throw error;

    // Old vendor is deleted: register a fresh one under a new ID
    const baseId = vendorId.replace(/_r\d+$/, "");
    return create(`${baseId}_r${Date.now()}`);
  }
};

export const updateVendor = async (vendorId, details) => {
  const { data } = await axios.patch(
    vendorUrl(vendorId),
    buildVendorBody(details),
    { headers: getCashfreeHeaders() },
  );
  return data;
};

export const markVendorDeleted = async (vendorId, vendor) => {
  // Use the existing vendor's details; do not send fabricated bank/KYC data.
  const { data } = await axios.put(
    vendorUrl(vendorId),
    {
      status: "DELETED",
      name: vendor.name,
      email: vendor.email,
      phone: String(vendor.phone),
      schedule_option: vendor.schedule_option ?? 1,
      ...(vendor.bank && { bank: vendor.bank }),
      ...(vendor.kyc_details && { kyc_details: vendor.kyc_details }),
    },
    { headers: getCashfreeHeaders() },
  );

  return data;
};
