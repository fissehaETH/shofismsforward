import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  RotateCw,
  Search,
  Slash,
} from 'lucide-react';
import type { DashboardSummary, DeliveryStatus, TransactionLog } from '../types';

interface LiveTransactionsTabProps {
  transactions: TransactionLog[];
  summary: DashboardSummary;
  isLoading: boolean;
  error: string | null;
  onRefresh: () => void;
  onResend: (txId: string) => Promise<void>;
  onSwitchToSalespeople: () => void;
  onSwitchToSimulator: () => void;
}

type StatusFilter = 'All' | DeliveryStatus;

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function formatEtb(amount: number): string {
  return `ETB ${amount.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function renderSanitizedText(text: string) {
  const parts = text.split('[Balance Hidden]');
  if (parts.length === 1) {
    return <span>{text}</span>;
  }
  return (
    <>
      {parts.map((part, idx) => (
        <span key={idx}>
          {part}
          {idx < parts.length - 1 && (
            <span className="inline-block rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-700 border border-slate-200">
              [Balance Hidden]
            </span>
          )}
        </span>
      ))}
    </>
  );
}

function StatusIndicator({ status }: { status: DeliveryStatus }) {
  if (status === 'Sent') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-800 border border-emerald-200 whitespace-nowrap">
        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
        Sent
      </span>
    );
  }
  if (status === 'Ignored') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-md bg-amber-50 px-2 py-1 text-xs font-medium text-amber-800 border border-amber-200 whitespace-nowrap">
        <Slash className="h-3.5 w-3.5 text-amber-700 shrink-0" aria-hidden="true" />
        Ignored
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md bg-red-50 px-2 py-1 text-xs font-medium text-red-800 border border-red-200 whitespace-nowrap">
      <AlertCircle className="h-3.5 w-3.5 text-red-700 shrink-0" aria-hidden="true" />
      Failed
    </span>
  );
}

export default function LiveTransactionsTab({
  transactions,
  summary,
  isLoading,
  error,
  onRefresh,
  onResend,
  onSwitchToSalespeople,
  onSwitchToSimulator,
}: LiveTransactionsTabProps) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [resendingId, setResendingId] = useState<string | null>(null);
  const [resendFeedback, setResendFeedback] = useState<{
    id: string;
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const filteredTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (statusFilter !== 'All' && tx.status !== statusFilter) return false;
      if (!q) return true;
      return (
        tx.bankName.toLowerCase().includes(q) ||
        tx.bankSenderId.toLowerCase().includes(q) ||
        tx.customerSender.toLowerCase().includes(q) ||
        tx.referenceId.toLowerCase().includes(q) ||
        tx.sanitizedMessage.toLowerCase().includes(q) ||
        (tx.assignedSalespersonName?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [transactions, statusFilter, searchQuery]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleResendClick = async (txId: string) => {
    setResendingId(txId);
    setResendFeedback(null);
    try {
      await onResend(txId);
      setResendFeedback({
        id: txId,
        type: 'success',
        message: 'Receipt resent via Telegram.',
      });
    } catch (err) {
      setResendFeedback({
        id: txId,
        type: 'error',
        message: err instanceof Error ? err.message : 'Resend failed.',
      });
    } finally {
      setResendingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Unified Summary KPI Strip */}
      <section
        aria-label="Daily Payment Summary"
        className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200"
      >
        <div className="p-5 sm:p-6">
          <p className="text-xs font-medium text-slate-500">Total Verified Today</p>
          <p className="mt-2 font-mono text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {formatEtb(summary.totalVerifiedToday)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            {summary.verifiedCountToday} verified {summary.verifiedCountToday === 1 ? 'deposit' : 'deposits'} forwarded today
          </p>
        </div>

        <div className="p-5 sm:p-6">
          <p className="text-xs font-medium text-slate-500">Delivery Success Rate</p>
          <p
            className={`mt-2 font-mono text-2xl sm:text-3xl font-semibold tracking-tight tabular-nums ${
              summary.deliverySuccessRate === null
                ? 'text-slate-900'
                : summary.deliverySuccessRate >= 95
                  ? 'text-emerald-700'
                  : summary.deliverySuccessRate >= 80
                    ? 'text-amber-700'
                    : 'text-red-700'
            }`}
          >
            {summary.deliverySuccessRate === null
              ? '—'
              : `${summary.deliverySuccessRate.toFixed(1)}%`}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
            <span>{summary.sentCount} sent</span>
            <span aria-hidden="true">·</span>
            <span>{summary.ignoredCount} ignored</span>
            <span aria-hidden="true">·</span>
            <span>{summary.failedCount} failed</span>
          </div>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            Today: {summary.todaySentCount} sent · {summary.todayFailedCount} failed
            {summary.lastFailureAt &&
            (!summary.lastDeliveryAt ||
              Date.parse(summary.lastFailureAt) > Date.parse(summary.lastDeliveryAt)) &&
            summary.lastFailureReason
              ? ` · Latest issue: ${summary.lastFailureReason}`
              : ''}
          </p>
        </div>

        <div className="p-5 sm:p-6 flex flex-col justify-between">
          <div>
            <p className="text-xs font-medium text-slate-500">Active On-Duty Staff</p>
            <p className="mt-2 font-display text-xl sm:text-2xl font-semibold text-slate-900 truncate">
              {summary.activeSalespeople.length === 0
                ? 'No One Assigned'
                : summary.activeSalespeople.length === 1
                  ? summary.activeSalespeople[0].name
                  : `${summary.activeSalespeople.length} Staff On Duty`}
            </p>
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-3 text-xs text-slate-500">
            <span className="truncate">
              {summary.activeSalespeople.length === 0 ? (
                'Assign staff to route alerts'
              ) : summary.activeSalespeople.length === 1 ? (
                <span className="font-mono tabular-nums">
                  Chat ID {summary.activeSalespeople[0].telegramChatId}
                </span>
              ) : (
                summary.activeSalespeople.map((s) => s.name).join(' · ')
              )}
            </span>
            <button
              type="button"
              onClick={onSwitchToSalespeople}
              className="font-medium text-teal-700 hover:text-teal-800 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              Manage Staff
            </button>
          </div>
        </div>
      </section>

      {/* Filter & Search Toolbar */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 sm:px-6 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1">
            <div className="relative flex-1 max-w-md">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search bank, sender, ref ID, or SMS text..."
                className="w-full min-h-[40px] rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/15"
              />
            </div>

            <div
              role="group"
              aria-label="Filter transactions by delivery status"
              className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 self-start"
            >
              {(['All', 'Sent', 'Ignored', 'Failed'] as StatusFilter[]).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setStatusFilter(status)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    statusFilter === status
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {status}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onRefresh}
              className="inline-flex items-center gap-1.5 min-h-[40px] rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin text-teal-700' : 'text-slate-500'}`}
                aria-hidden="true"
              />
              Refresh Feed
            </button>
          </div>
        </div>

        {error && (
          <div className="px-6 py-3 bg-red-50 border-b border-red-200 text-xs text-red-800 flex items-center justify-between gap-4">
            <span>{error}</span>
            <button
              type="button"
              onClick={onRefresh}
              className="font-medium underline hover:no-underline shrink-0 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {resendFeedback && (
          <div
            className={`px-6 py-2.5 border-b text-xs flex items-center justify-between gap-4 ${
              resendFeedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            <span>{resendFeedback.message}</span>
            <button
              type="button"
              onClick={() => setResendFeedback(null)}
              className="font-medium underline hover:no-underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Loading Skeleton */}
        {isLoading && transactions.length === 0 ? (
          <div className="divide-y divide-slate-200">
            {[1, 2, 3, 4].map((row) => (
              <div key={row} className="px-6 py-4 flex items-center justify-between gap-4">
                <div className="h-4 w-16 rounded bg-slate-100" />
                <div className="h-4 w-40 rounded bg-slate-100" />
                <div className="h-4 w-28 rounded bg-slate-100" />
                <div className="h-4 w-64 rounded bg-slate-100 hidden md:block" />
                <div className="h-6 w-20 rounded bg-slate-100" />
              </div>
            ))}
          </div>
        ) : filteredTransactions.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="font-display text-base font-semibold text-slate-900">
              No matching transactions found
            </p>
            <p className="mt-1 text-sm text-slate-500 max-w-md mx-auto">
              {transactions.length === 0
                ? 'Incoming bank SMS alerts sent to your webhook will appear here automatically.'
                : 'Adjust your search query or status filter to view other logged alerts.'}
            </p>
            <button
              type="button"
              onClick={onSwitchToSimulator}
              className="mt-4 inline-flex items-center justify-center min-h-[40px] rounded-lg bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 transition-colors cursor-pointer"
            >
              Simulate Incoming SMS
            </button>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                    <th className="py-3 pl-6 pr-3 whitespace-nowrap">Time</th>
                    <th className="py-3 px-3 whitespace-nowrap">Bank &amp; Ref</th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">Amount</th>
                    <th className="py-3 px-3 whitespace-nowrap">Sender</th>
                    <th className="py-3 px-3">Masked Message</th>
                    <th className="py-3 px-3 whitespace-nowrap">Assigned To</th>
                    <th className="py-3 pl-3 pr-6 text-right whitespace-nowrap">Telegram Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {filteredTransactions.map((tx) => {
                    const isExpanded = Boolean(expandedIds[tx.id]);
                    return (
                      <tr
                        key={tx.id}
                        className="hover:bg-slate-50/80 transition-colors align-top"
                      >
                        <td className="py-3.5 pl-6 pr-3 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                          <div>{formatTime(tx.timestamp || tx.createdAt)}</div>
                          <div className="text-[11px] text-slate-400 mt-0.5">{tx.source}</div>
                        </td>

                        <td className="py-3.5 px-3 whitespace-nowrap">
                          <div className="font-medium text-slate-900">{tx.bankSenderId}</div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
                            <span className="truncate max-w-[140px]">{tx.bankName}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{tx.referenceId}</span>
                          </div>
                        </td>

                        <td className="py-3.5 px-3 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                          {tx.amount !== null ? tx.amountFormatted : '—'}
                        </td>

                        <td className="py-3.5 px-3 text-slate-700 whitespace-nowrap">
                          <span className="block truncate max-w-[150px]">{tx.customerSender}</span>
                        </td>

                        <td className="py-3.5 px-3 max-w-sm">
                          <p className={`text-xs leading-relaxed text-slate-600 ${isExpanded ? '' : 'line-clamp-2'}`}>
                            {renderSanitizedText(tx.sanitizedMessage)}
                          </p>
                          <div className="mt-1 flex items-center gap-3 text-[11px] text-slate-500">
                            <button
                              type="button"
                              onClick={() => toggleExpand(tx.id)}
                              className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                            >
                              {isExpanded ? (
                                <>
                                  Less <ChevronUp className="h-3 w-3" aria-hidden="true" />
                                </>
                              ) : (
                                <>
                                  Details <ChevronDown className="h-3 w-3" aria-hidden="true" />
                                </>
                              )}
                            </button>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">{tx.statusReason}</span>
                          </div>
                        </td>

                        <td className="py-3.5 px-3 text-slate-700 whitespace-nowrap">
                          {tx.assignedSalespersonName ? (
                            <div className="max-w-[180px]">
                              <div
                                title={tx.assignedSalespersonName}
                                className="font-medium text-slate-900 text-xs truncate"
                              >
                                {tx.assignedSalespersonName}
                              </div>
                              <div
                                title={tx.assignedTelegramChatId || undefined}
                                className="font-mono text-[11px] text-slate-500 tabular-nums truncate"
                              >
                                {tx.assignedTelegramChatId}
                              </div>
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>

                        <td className="py-3.5 pl-3 pr-6 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-2">
                            <StatusIndicator status={tx.status} />
                            {tx.status === 'Failed' && (
                              <button
                                type="button"
                                onClick={() => handleResendClick(tx.id)}
                                disabled={resendingId === tx.id}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer"
                              >
                                <RotateCw
                                  className={`h-3 w-3 ${resendingId === tx.id ? 'animate-spin' : ''}`}
                                  aria-hidden="true"
                                />
                                {resendingId === tx.id ? 'Sending' : 'Resend'}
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

            {/* Mobile List */}
            <div className="md:hidden divide-y divide-slate-200">
              {filteredTransactions.map((tx) => (
                <div key={tx.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 text-xs text-slate-500">
                        <span className="font-semibold text-slate-900">{tx.bankSenderId}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{formatTime(tx.timestamp || tx.createdAt)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{tx.referenceId}</span>
                      </div>
                      <p className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                        {tx.amount !== null ? tx.amountFormatted : 'No Amount'}
                      </p>
                    </div>
                    <StatusIndicator status={tx.status} />
                  </div>

                  <div className="text-xs text-slate-600 leading-relaxed">
                    {renderSanitizedText(tx.sanitizedMessage)}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1 text-xs text-slate-500">
                    <span>
                      {tx.customerSender}
                      {tx.assignedSalespersonName ? ` · To ${tx.assignedSalespersonName}` : ''}
                    </span>
                    {tx.status === 'Failed' && (
                      <button
                        type="button"
                        onClick={() => handleResendClick(tx.id)}
                        disabled={resendingId === tx.id}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        <RotateCw
                          className={`h-3 w-3 ${resendingId === tx.id ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        Resend
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
