export type DeliveryStatus = 'Sent' | 'Ignored' | 'Failed';

export type TransactionSource = 'Webhook' | 'Simulator';

export interface UserProfile {
  id: string;
  email: string;
  phoneNumber: string;
  shopName: string;
  createdAt: string;
  updatedAt: string;
}

export interface SheetSyncStatus {
  synced: boolean;
  message?: string;
}

export interface AuthResponse {
  token: string;
  user: UserProfile;
  sheetSync: SheetSyncStatus;
  persistentEncryptionKey: boolean;
}

export interface Salesperson {
  id: string;
  name: string;
  phoneNote: string;
  telegramChatId: string;
  isOnDuty: boolean;
  createdAt: string;
}

export interface DeliveryTargetResult {
  id: string;
  name: string;
  telegramChatId: string;
  ok: boolean;
  error?: string;
}

export interface TransactionLog {
  id: string;
  clientMessageId?: string;
  bankSenderId: string;
  bankName: string;
  amount: number | null;
  amountFormatted: string;
  customerSender: string;
  referenceId: string;
  rawMessage: string;
  sanitizedMessage: string;
  balanceMasked: boolean;
  status: DeliveryStatus;
  statusReason: string;
  assignedSalespersonId: string | null;
  assignedSalespersonName: string | null;
  assignedTelegramChatId: string | null;
  deliveryTargets?: DeliveryTargetResult[];
  source: TransactionSource;
  timestamp: string;
  createdAt: string;
}

export interface AppSettingsPublic {
  bankWhitelist: string[];
  hideAccountBalance: boolean;
  ignoreDebitsAndOtps: boolean;
  webhookApiKey: string;
  hasBotToken: boolean;
  botTokenMasked: string;
  botUsername: string | null;
  botTokenLockedByEnv?: boolean;
  appsScriptUrl?: string;
}

export interface DashboardSummary {
  totalVerifiedToday: number;
  verifiedCountToday: number;
  totalCount: number;
  sentCount: number;
  ignoredCount: number;
  failedCount: number;
  todaySentCount: number;
  todayFailedCount: number;
  deliverySuccessRate: number | null;
  lastDeliveryAt: string | null;
  lastFailureAt: string | null;
  lastFailureReason: string | null;
  activeSalesperson: Salesperson | null;
  activeSalespeople: Salesperson[];
}

export interface TransactionsResponse {
  transactions: TransactionLog[];
  summary: DashboardSummary;
}

export interface SimulateSmsResponse {
  transaction: TransactionLog;
  pipeline: {
    whitelisted: boolean;
    creditApproved: boolean;
    balanceMasked: boolean;
    extractedAmount: string;
    extractedSender: string;
    extractedRef: string;
    telegramAttempted: boolean;
    telegramSuccess: boolean;
  };
}

export interface AndroidBridgeStatus {
  isAndroidApp: boolean;
  receiveSmsGranted: boolean;
  readSmsGranted: boolean;
  notificationPermissionGranted: boolean;
  batteryUnrestricted: boolean;
  forwardingEnabled: boolean;
  webhookConfigured: boolean;
  webhookUrl: string;
  lastStatus: string;
  lastAt: string;
}

export interface ShopPayAndroidBridge {
  getStatusJson: () => string;
  requestSmsPermissions: () => void;
  requestBatteryUnrestricted: () => void;
  setForwardingEnabled: (enabled: boolean) => void;
  syncWebhookConfig: (webhookUrl: string, apiKey: string) => void;
  openNativeSettings: () => void;
}

declare global {
  interface Window {
    ShopPayAndroid?: ShopPayAndroidBridge;
  }
}

