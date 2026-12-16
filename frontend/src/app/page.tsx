"use client";

import React, {useState, useEffect} from 'react';
import {LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer} from 'recharts';
import {defaultStudy, studyLabel, toChart, type Observation, type Study} from '../data/series';

const API = `${process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:8000'}/api/v1`;
const COLORS = ['#3B82F6', '#EF4444', '#10B981', '#F59E0B', '#8B5CF6', '#EC4899', '#14B8A6', '#6B7280', '#84CC16', '#F97316'];

async function getJson<T>(path: string, signal: AbortSignal): Promise<T> {
    const res = await fetch(`${API}${path}`, {signal});
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
}

export default function Dashboard() {
    const [studies, setStudies] = useState<Study[]>([]);
    const [studyId, setStudyId] = useState<number>();
    const [records, setRecords] = useState<Observation[]>([]);
    const [message, setMessage] = useState('Loading studies...');

    // Run `load`; show a failure, but ignore the answer to a request that is no longer wanted
    const run = (load: (signal: AbortSignal) => Promise<void>) => {
        const request = new AbortController();
        load(request.signal).catch(err => {
            if (!request.signal.aborted) setMessage(`The API at ${API} did not answer as expected (${err.message}).`);
        });
        return () => request.abort();
    };

    useEffect(() => run(async signal => {
        const found = await getJson<Study[]>('/studies', signal);
        setStudies(found);
        setStudyId(defaultStudy(found)?.id);
        if (found.length === 0) setMessage('The database holds no study yet.');
    }), []);

    useEffect(() => {
        if (studyId === undefined) return;
        setRecords([]);
        setMessage('Loading data...');
        return run(async signal => {
            const found = await getJson<Observation[]>(`/visualize?study_id=${studyId}`, signal);
            setRecords(found);
            setMessage(found.length === 0 ? 'This study has no stored values.' : '');
        });
    }, [studyId]);

    const study = studies.find(s => s.id === studyId);
    const chart = toChart(records);
    const details: [string, unknown][] = study ? [
        ['Condition', study.condition],
        ['Disease DOID', study.disease_doid],
        ['Licence', study.metadata.license],
        ['DOI', study.metadata.doi],
        ['Units before log2', study.metadata.units],
        ['Baseline time', study.metadata.baseline_time != null ? `${study.metadata.baseline_time} ${chart.unit}` : null],
    ] : [];

    return (
        <div className="min-h-screen bg-gray-50 flex flex-col">
            <nav className="bg-white shadow-xs border-b border-gray-200 px-6 py-4 flex justify-between items-center">
                <h1 className="text-2xl font-extrabold text-blue-700 tracking-tight">Chronos<span
                    className="text-gray-800">PTM</span></h1>
                <div className="flex space-x-4">
                    <input
                        type="text"
                        placeholder="Search Gene (e.g., TP53)..."
                        className="border border-gray-300 rounded-md px-4 py-2 text-sm focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                    />
                    <button
                        className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-md text-sm font-medium transition-colors">
                        Search
                    </button>
                </div>
            </nav>

            <main className="flex-1 max-w-7xl w-full mx-auto p-6 grid grid-cols-1 lg:grid-cols-4 gap-6">

                <div className="lg:col-span-1 space-y-6">
                    <div className="bg-white p-5 rounded-lg shadow-xs border border-gray-200">
                        <h2 className="text-lg font-semibold text-gray-800 mb-4">Dataset Controls</h2>
                        <div className="space-y-4">
                            <div>
                                <label
                                    className="block text-xs font-medium text-gray-500 uppercase tracking-wider mb-1">Select
                                    Study</label>
                                <select
                                    value={studyId ?? ''}
                                    onChange={e => setStudyId(Number(e.target.value))}
                                    disabled={studies.length === 0}
                                    className="w-full border border-gray-300 rounded-md p-2 text-sm bg-gray-50">
                                    {studies.map(s => <option key={s.id} value={s.id}>{studyLabel(s)}</option>)}
                                </select>
                            </div>
                            <button
                                onClick={() => window.open(`${API}/export?study_id=${studyId}`, '_blank')}
                                disabled={records.length === 0}
                                className="w-full mt-4 bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white py-2 rounded-md text-sm font-medium transition-colors flex justify-center items-center"
                            >
                                <svg className="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2"
                                          d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"></path>
                                </svg>
                                Export Wide Matrix (CSV)
                            </button>
                        </div>
                    </div>

                    <div className="bg-white p-5 rounded-lg shadow-xs border border-gray-200">
                        <h2 className="text-sm font-semibold text-gray-800 mb-2">Study Metadata</h2>
                        {details.map(([name, value]) => (
                            <p key={name} className="text-xs text-gray-600 mb-1 break-words">
                                <strong>{name}:</strong> {String(value ?? 'not stored')}
                            </p>
                        ))}
                    </div>
                </div>

                <div className="lg:col-span-3 bg-white p-6 rounded-lg shadow-xs border border-gray-200">
                    <div className="flex justify-between items-center mb-6">
                        <h2 className="text-xl font-bold text-gray-800">Temporal Dynamics (Log2 Fold Change)</h2>
                        {message && <span role="status" className="text-sm text-gray-600">{message}</span>}
                    </div>

                    <div className="w-full h-[500px]">
                        <ResponsiveContainer width="100%" height="100%">
                            <LineChart data={chart.points} margin={{top: 10, right: 30, left: 0, bottom: 0}}>
                                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E5E7EB"/>
                                <XAxis dataKey="time" type="number" domain={['dataMin', 'dataMax']}
                                       ticks={chart.points.map(p => p.time)}
                                       tickFormatter={t => String(+Number(t).toFixed(3))} unit={chart.unit && ` ${chart.unit}`}
                                       stroke="#6B7280" tick={{fill: '#6B7280'}}/>
                                <YAxis stroke="#6B7280" tick={{fill: '#6B7280'}}
                                       domain={['dataMin - 1', 'dataMax + 1']}
                                       tickFormatter={v => Number(v).toFixed(1)}/>
                                <Tooltip
                                    itemSorter={() => 0}
                                    formatter={v => Number(v).toFixed(2)}
                                    labelFormatter={t => `${+Number(t).toFixed(3)} ${chart.unit}`}
                                    contentStyle={{
                                        backgroundColor: '#fff',
                                        borderRadius: '8px',
                                        border: 'none',
                                        boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)'
                                    }}
                                />
                                <Legend itemSorter={null} wrapperStyle={{paddingTop: '20px'}}/>
                                {chart.series.map((series, i) => (
                                    <Line key={series.id} name={series.label} dataKey={p => p.values[series.id]}
                                          type="linear" stroke={COLORS[i % COLORS.length]} strokeWidth={3}
                                          dot={{r: 4}} activeDot={{r: 6}} isAnimationActive={false}/>
                                ))}
                            </LineChart>
                        </ResponsiveContainer>
                    </div>
                    {chart.points.length > 0 && (
                        <p className="text-xs text-gray-600">
                            Values are relative to the study&apos;s baseline, which is 0 by definition; the ETL does not store it.
                            {chart.totalSeries > chart.series.length &&
                                ` Showing the first ${chart.series.length} of ${chart.totalSeries} sites; the export has all.`}
                            {chart.imputedValues > 0 &&
                                ` ${chart.imputedValues} of the ${chart.shownValues} values shown are imputed, not measured.`}
                        </p>
                    )}
                </div>

            </main>
        </div>
    );
}
