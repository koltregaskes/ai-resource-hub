import { useEffect, useRef, useState } from 'react';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  Filler,
  type ChartOptions,
} from 'chart.js';
import { Line } from 'react-chartjs-2';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Title, Tooltip, Legend, Filler);

interface PricePoint {
  date: string;
  inputPrice: number;
  outputPrice: number;
}

interface Props {
  data: PricePoint[];
  modelName: string;
  providerColour: string;
}

function readThemePalette() {
  if (typeof document === 'undefined') {
    return {
      textPrimary: '#f1f5f9',
      textSecondary: '#94a3b8',
      textMuted: '#64748b',
      grid: 'rgba(255, 241, 224, 0.12)',
    };
  }
  const styles = getComputedStyle(document.documentElement);
  return {
    textPrimary: styles.getPropertyValue('--color-text-primary').trim() || '#f1f5f9',
    textSecondary: styles.getPropertyValue('--color-text-secondary').trim() || '#94a3b8',
    textMuted: styles.getPropertyValue('--color-text-muted').trim() || '#64748b',
    grid: styles.getPropertyValue('--color-border').trim() || 'rgba(255, 241, 224, 0.12)',
  };
}

export default function PriceTrendChart({ data, modelName, providerColour }: Props) {
  const chartRef = useRef<ChartJS<'line'> | null>(null);
  const [palette, setPalette] = useState(readThemePalette);

  useEffect(() => {
    setPalette(readThemePalette());
    const observer = new MutationObserver(() => {
      setPalette(readThemePalette());
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);

  if (data.length < 2) return null;

  const labels = data.map(d => {
    const dt = new Date(d.date);
    return dt.toLocaleDateString('en-GB', { month: 'short', day: 'numeric' });
  });

  const chartData = {
    labels,
    datasets: [
      {
        label: 'Input $/M',
        data: data.map(d => d.inputPrice),
        borderColor: providerColour,
        backgroundColor: providerColour + '20',
        borderWidth: 2,
        pointRadius: 3,
        pointHoverRadius: 5,
        tension: 0.3,
        fill: true,
      },
      {
        label: 'Output $/M',
        data: data.map(d => d.outputPrice),
        borderColor: palette.textSecondary,
        backgroundColor: '#94a3b820',
        borderWidth: 2,
        pointRadius: 3,
        pointHoverRadius: 5,
        tension: 0.3,
        borderDash: [5, 5],
        fill: false,
      },
    ],
  };

  const options: ChartOptions<'line'> = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: {
      mode: 'index',
      intersect: false,
    },
    plugins: {
      legend: {
        position: 'top',
        labels: {
          color: palette.textSecondary,
          font: { size: 12, family: 'Inter, system-ui, sans-serif' },
          usePointStyle: true,
          pointStyle: 'circle',
          padding: 16,
        },
      },
      title: {
        display: true,
        text: `${modelName} — Price History`,
        color: palette.textPrimary,
        font: { size: 14, weight: 'bold', family: 'Inter, system-ui, sans-serif' },
        padding: { bottom: 12 },
      },
      tooltip: {
        backgroundColor: '#1a1a2e',
        titleColor: '#f1f5f9',
        bodyColor: '#94a3b8',
        borderColor: '#2a2a4e',
        borderWidth: 1,
        padding: 10,
        displayColors: true,
        titleFont: { size: 12, weight: 'bold', family: 'Inter, system-ui, sans-serif' },
        bodyFont: { size: 12, family: 'Inter, system-ui, sans-serif' },
        footerFont: { size: 12, family: 'Inter, system-ui, sans-serif' },
        callbacks: {
          label: (ctx) => {
            const y = ctx.parsed.y;
            return y == null ? `${ctx.dataset.label}: $0.00` : `${ctx.dataset.label}: $${y.toFixed(2)}`;
          },
        },
      },
    },
    scales: {
      x: {
        ticks: {
          color: palette.textMuted,
          font: { size: 12, family: 'Inter, system-ui, sans-serif' },
        },
        grid: { color: palette.grid },
      },
      y: {
        beginAtZero: true,
        ticks: {
          color: palette.textMuted,
          font: { size: 12, family: 'Inter, system-ui, sans-serif' },
          callback: (value) => `$${value}`,
        },
        grid: { color: palette.grid },
      },
    },
  };

  return (
    <div style={{ height: '300px', position: 'relative' }}>
      <Line role="img" aria-label="Model price trend chart" ref={chartRef} data={chartData} options={options} />
    </div>
  );
}
