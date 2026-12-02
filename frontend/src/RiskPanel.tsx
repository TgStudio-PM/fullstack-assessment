import { Database, ShieldCheck } from 'lucide-react';
import type { Run } from './api';
import { integer, money } from './format';

export function RiskPanel({ tradeCount, run }: { tradeCount?: number; run?: Run }) {
  const result = run?.risk_result;
  const riskTask = run?.nodes.T4;
  const skipped = riskTask?.status === 'SKIPPED';
  const scanned = result?.scanned_count ?? tradeCount;
  const empty = skipped ? `本批次已跳过扫描 · ${riskTask.reason}`
    : riskTask?.reason ?? (run?.status === 'RUNNING' ? '等待 T4 扫描完成。' : '启动执行后，T4 将扫描模拟交易流水。');
  return (
    <section className="panel risk-panel" aria-labelledby="risk-title">
      <header className="panel-header">
        <h2 id="risk-title"><ShieldCheck size={19} /> 风控扫描结果</h2>
        <span className="risk-rule">高风险账户 <span aria-hidden="true">·</span> 单笔 ≥ {money.format((result?.threshold_cents ?? 5_000_000) / 100)}</span>
      </header>
      <div className="risk-body">
        <dl className="risk-metrics">
          <div>
            <dt>{result ? '扫描交易' : skipped || riskTask?.status === 'FAILED' ? '可用流水' : '待扫描流水'}</dt>
            <dd>{scanned == null ? '—' : integer.format(scanned)}</dd>
          </div>
          <div>
            <dt>命中交易</dt>
            <dd className={result?.matched_count ? 'hit-count' : undefined}>{result ? integer.format(result.matched_count) : '—'}</dd>
          </div>
          <div>
            <dt>命中金额合计</dt>
            <dd>{result ? money.format(result.matched_amount_cents / 100) : '—'}</dd>
          </div>
        </dl>
        {result?.samples.length ? (
          <div className="trade-scroll" tabIndex={0} aria-label="按金额降序显示的命中明细，最多十条">
            <table>
              <thead><tr><th>流水号</th><th>账户 ID</th><th>交易类型</th><th className="amount">交易金额（CNY）</th><th>风险等级</th></tr></thead>
              <tbody>
                {result.samples.map((trade) => (
                  <tr key={trade.trade_id}><td className="number">{trade.trade_id}</td><td className="number">{trade.account_id}</td>
                    <td>{trade.trade_type}</td><td className="number amount">{money.format(trade.amount_cents / 100)}</td>
                    <td><span className="risk-level">高风险</span></td></tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="risk-empty"><Database size={21} /><span>{result ? '本批次未命中高风险交易。' : empty}</span></div>
        )}
      </div>
    </section>
  );
}
