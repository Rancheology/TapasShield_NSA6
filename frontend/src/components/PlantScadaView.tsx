import React, { useState, useEffect } from 'react';
import { 
  Gauge, 
  Droplets, 
  CheckCircle2 
} from 'lucide-react';
import { 
  LineChart, 
  Line, 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  ResponsiveContainer, 
  Legend 
} from 'recharts';

interface PlantScadaViewProps {
  telemetry: any;
  diagnostics: any;
  rawPhysics: any;
}

export const PlantScadaView: React.FC<PlantScadaViewProps> = ({
  telemetry,
  diagnostics,
  rawPhysics,
}) => {
  const [history, setHistory] = useState<any[]>([]);

  const pressure = telemetry?.pressure_bar ?? 12.0;
  const steamTemp = telemetry?.steam_temp_c ?? 188.0;
  const stackTemp = telemetry?.stack_temp_c ?? 220.0;
  const waterLevel = telemetry?.drum_water_level_pct ?? 65.0;

  const eff = diagnostics?.efficiency ?? {};
  const chem = diagnostics?.chemistry ?? {};

  const currentEff = eff.efficiency_pct ?? 85.5;
  // Append history sliding window for charts
  useEffect(() => {
    if (!telemetry?.timestamp) return;
    const timeLabel = new Date().toLocaleTimeString();
    setHistory((prev) => {
      const updated = [
        ...prev,
        {
          time: timeLabel,
          pressure: Number(pressure.toFixed(2)),
          stackTemp: Number(stackTemp.toFixed(1)),
          efficiency: Number(currentEff.toFixed(1)),
        },
      ];
      return updated.slice(-25); // Keep last 25 ticks
    });
  }, [telemetry?.seq_no]);

  return (
    <div className="space-y-6">
      {/* Efficiency estimate */}
      <div>
        {/* KPI 1: IS 8753 Efficiency */}
        <div className="bg-black border border-gray-800 rounded-xl p-4 shadow-xl">
          <div className="flex items-center justify-between text-gray-400 mb-2">
            <span className="text-xs font-mono uppercase tracking-wider">IS 8753 Efficiency</span>
            <Gauge className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="flex items-baseline gap-2 mb-1">
            <span className={`text-3xl font-extrabold font-mono ${currentEff < 82.0 ? 'text-amber-400' : 'text-emerald-400'}`}>
              {currentEff.toFixed(1)}%
            </span>
            <span className="text-xs text-gray-500 font-mono">Baseline: 86.5%</span>
          </div>
          <div className="text-xs text-gray-400 flex items-center justify-between">
            <span>Dry Flue Loss: {eff.loss_dry_flue_pct ?? 8.8}%</span>
            <span className={currentEff < 86.5 ? 'text-amber-400' : 'text-emerald-400'}>
              {(currentEff - 86.5).toFixed(1)}%
            </span>
          </div>
        </div>

      </div>

      {/* Real-time Charts Section */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Chart 1: Thermodynamic Pressures & Temperatures */}
        <div className="bg-black border border-gray-800 rounded-xl p-5 shadow-xl">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-bold text-gray-100 uppercase tracking-wide">
                Steam Pressure & Flue Stack Temperature Drift
              </h3>
              <p className="text-xs font-mono text-gray-400">
                P_steam (bar) vs T_stack (°C)
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs font-mono">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 inline-block" /> Pressure
              <span className="w-2.5 h-2.5 rounded-full bg-amber-400 inline-block ml-2" /> Stack Temp
            </div>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={history}>
                <CartesianGrid strokeDasharray="3 3" stroke="#C8D2E0" />
                <XAxis dataKey="time" stroke="#9CA6B4" tick={{ fontSize: 10, fill: '#7F8694' }} />
                <YAxis yAxisId="left" stroke="#10B981" domain={[0, 20]} tick={{ fontSize: 10, fill: '#10B981' }} />
                <YAxis yAxisId="right" orientation="right" stroke="#F59E0B" domain={[150, 350]} tick={{ fontSize: 10, fill: '#F59E0B' }} />
                <Tooltip
                  contentStyle={{ backgroundColor: '#D5DDF0', borderColor: '#AAB8CC', borderRadius: '8px' }}
                  labelStyle={{ color: '#47566B', fontFamily: 'monospace' }}
                />
                <Line
                  yAxisId="left"
                  type="monotone"
                  dataKey="pressure"
                  stroke="#10B981"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="stackTemp"
                  stroke="#F59E0B"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 2: Boiler Efficiency & Financial Loss */}
        <div className="bg-black border border-gray-800 rounded-xl p-5 shadow-xl">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-bold text-gray-100 uppercase tracking-wide">
                Thermal Efficiency (simulated)
              </h3>
              <p className="text-xs font-mono text-gray-400">
                IS 8753 Indirect η (%)
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs font-mono">
              <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 inline-block" /> Efficiency
            </div>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={history}>
                <CartesianGrid strokeDasharray="3 3" stroke="#C8D2E0" />
                <XAxis dataKey="time" stroke="#9CA6B4" tick={{ fontSize: 10, fill: '#7F8694' }} />
                <YAxis yAxisId="left" stroke="#06B6D4" domain={[70, 95]} tick={{ fontSize: 10, fill: '#06B6D4' }} />
                <Tooltip
                  contentStyle={{ backgroundColor: '#D5DDF0', borderColor: '#AAB8CC', borderRadius: '8px' }}
                  labelStyle={{ color: '#47566B', fontFamily: 'monospace' }}
                />
                <Line
                  yAxisId="left"
                  type="monotone"
                  dataKey="efficiency"
                  stroke="#06B6D4"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Water chemistry */}
      <div>
        {/* Boiler Water Chemistry & CoC */}
        <div className="bg-black border border-gray-800 rounded-xl p-5 shadow-xl">
          <h3 className="text-sm font-bold text-gray-100 uppercase tracking-wide mb-3 flex items-center gap-2">
            <Droplets className="w-4 h-4 text-blue-400" />
            Water Quality, pH & Cycles of Concentration (CoC)
          </h3>

          <div className="space-y-3 text-xs font-mono">
            <div className="flex justify-between p-2.5 rounded bg-gray-900 border border-gray-800">
              <span className="text-gray-400">Boiler Drum TDS (AT-101):</span>
              <span className="font-bold text-gray-200">{(chem.boiler_tds_ppm ?? 2100).toFixed(0)} ppm</span>
            </div>

            <div className="flex justify-between p-2.5 rounded bg-gray-900 border border-gray-800">
              <span className="text-gray-400">Softened Feedwater TDS:</span>
              <span className="text-gray-300">{(chem.feedwater_tds_ppm ?? 350).toFixed(0)} ppm</span>
            </div>

            <div className="flex justify-between p-2.5 rounded bg-gray-900 border border-gray-800">
              <span className="text-gray-400">Cycles of Concentration (CoC):</span>
              <span className="font-bold text-cyan-400">{(chem.cycles_of_concentration ?? 6.0).toFixed(2)}x</span>
            </div>

            <div className="flex justify-between p-2.5 rounded bg-gray-900 border border-gray-800">
              <span className="text-gray-400">Boiler Water pH:</span>
              <span className="font-bold text-emerald-400">{(chem.ph_level ?? 9.8).toFixed(1)} (Optimal 9.5-10.5)</span>
            </div>

            <div className="flex justify-between p-2.5 rounded bg-gray-900 border border-gray-800">
              <span className="text-gray-400">Blowdown Status:</span>
              <span className="text-emerald-400 flex items-center gap-1 font-semibold">
                <CheckCircle2 className="w-3.5 h-3.5" /> {chem.tds_status ?? 'OPTIMAL'}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
