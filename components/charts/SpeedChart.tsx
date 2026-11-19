'use client';

import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  TimeScale,
  Filler,
} from 'chart.js';
import 'chartjs-adapter-date-fns';
import { Line } from 'react-chartjs-2';
import { SpeedtestResult } from '@/lib/api';
import type { getContract } from '@/src/contract';

ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  TimeScale,
  Filler
);

interface SpeedChartProps {
  data: SpeedtestResult[];
  height?: number;
  /** Normalised contract (see src/contract.js); omit or disabled = no reference lines. */
  contract?: ReturnType<typeof getContract>;
}

export default function SpeedChart({ data, height = 250, contract }: SpeedChartProps) {
  const successfulTests = data
    .filter((t) => t.success)
    .sort((a, b) => a.timestamp - b.timestamp);

  // Contracted speed as flat dashed reference lines spanning the data.
  const first = successfulTests[0]?.timestamp;
  const last = successfulTests[successfulTests.length - 1]?.timestamp;
  const referenceLine = (label: string, mbps: number, color: string) => ({
    label,
    data: [
      { x: first, y: mbps },
      { x: last, y: mbps },
    ],
    borderColor: color,
    backgroundColor: 'transparent',
    borderWidth: 1.5,
    borderDash: [6, 4],
    pointRadius: 0,
    pointHoverRadius: 0,
    fill: false,
  });
  const referenceLines =
    contract?.enabled && first !== undefined
      ? [
          ...(contract.downloadMbps > 0
            ? [referenceLine('Contracted download', contract.downloadMbps, 'rgba(34, 197, 94, 0.7)')]
            : []),
          ...(contract.uploadMbps > 0
            ? [referenceLine('Contracted upload', contract.uploadMbps, 'rgba(59, 130, 246, 0.7)')]
            : []),
        ]
      : [];

  const chartData = {
    datasets: [
      {
        label: 'Download',
        data: successfulTests.map((t) => ({
          x: t.timestamp,
          y: t.download_mbps,
        })),
        borderColor: 'rgb(34, 197, 94)',
        backgroundColor: 'rgba(34, 197, 94, 0.1)',
        borderWidth: 2,
        pointRadius: 4,
        pointHoverRadius: 6,
        tension: 0.3,
        fill: true,
      },
      {
        label: 'Upload',
        data: successfulTests.map((t) => ({
          x: t.timestamp,
          y: t.upload_mbps,
        })),
        borderColor: 'rgb(59, 130, 246)',
        backgroundColor: 'rgba(59, 130, 246, 0.1)',
        borderWidth: 2,
        pointRadius: 4,
        pointHoverRadius: 6,
        tension: 0.3,
        fill: true,
      },
      ...referenceLines,
    ],
  };

  const options = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: {
      mode: 'index' as const,
      intersect: false,
    },
    plugins: {
      legend: {
        position: 'top' as const,
        labels: {
          color: '#9ca3af',
          usePointStyle: true,
          padding: 20,
        },
      },
      tooltip: {
        backgroundColor: 'rgba(17, 24, 39, 0.9)',
        titleColor: '#fff',
        bodyColor: '#d1d5db',
        borderColor: '#374151',
        borderWidth: 1,
        callbacks: {
          label: (context: any) => {
            return `${context.dataset.label}: ${context.parsed.y?.toFixed(1)} Mbps`;
          },
        },
      },
    },
    scales: {
      x: {
        type: 'time' as const,
        time: {
          unit: 'day' as const,
          displayFormats: {
            day: 'MMM d',
          },
        },
        grid: {
          color: 'rgba(75, 85, 99, 0.3)',
        },
        ticks: {
          color: '#9ca3af',
        },
      },
      y: {
        beginAtZero: true,
        grid: {
          color: 'rgba(75, 85, 99, 0.3)',
        },
        ticks: {
          color: '#9ca3af',
          callback: (value: any) => `${value} Mbps`,
        },
      },
    },
  };

  if (successfulTests.length === 0) {
    return (
      <div
        className="flex items-center justify-center text-gray-500"
        style={{ height }}
      >
        No speedtest data available
      </div>
    );
  }

  return (
    <div style={{ height }}>
      <Line data={chartData} options={options} />
    </div>
  );
}
