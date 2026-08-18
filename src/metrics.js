'use strict';

function prometheusMetrics(database) {
  const metrics = database.metrics();
  const statusCounts = new Map(metrics.statuses.map((item) => [item.status, item.count]));
  const lines = [
    '# HELP webhook_hub_tenants_total 租户总数',
    '# TYPE webhook_hub_tenants_total gauge',
    `webhook_hub_tenants_total ${metrics.tenants}`,
    '# HELP webhook_hub_endpoints_total 活跃端点总数',
    '# TYPE webhook_hub_endpoints_total gauge',
    `webhook_hub_endpoints_total ${metrics.endpoints}`,
    '# HELP webhook_hub_events_total 按状态统计的事件数',
    '# TYPE webhook_hub_events_total gauge'
  ];
  for (const status of ['pending', 'processing', 'retry', 'delivered', 'dead']) {
    lines.push(`webhook_hub_events_total{status="${status}"} ${statusCounts.get(status) || 0}`);
  }
  return `${lines.join('\n')}\n`;
}

module.exports = { prometheusMetrics };
