// Turns the answers of the ChronosPTM API into what the page shows. No React here, so that `node --test` can run it.

export type Study = {
    id: number;
    name: string | null;
    condition: string | null;
    disease_doid: string | null;
    metadata: {
        license?: string | null;
        doi?: string | null;
        source?: unknown;
        baseline_time?: number | null;
        units?: string | null;
    };
};

export type Observation = {
    protein_ptm: string;
    uniprot_id: string;
    modification_type: string;
    time_value: number;
    time_unit: string;
    log2fc: number;
    is_imputed: boolean;
};

export type Point = {time: number; values: Record<string, number>};
export type Series = {id: string; label: string};

export const studyLabel = (study: Study) => study.name || `Study ${study.id}`;

/** The study stored last, which has the highest id. */
export const defaultStudy = (studies: Study[]): Study | undefined =>
    studies.reduce<Study | undefined>((last, s) => (!last || s.id > last.id ? s : last), undefined);

/** One point per time and one series per site; a missing value stays missing. Only the first `limit` sites are drawn. */
export function toChart(records: Observation[], limit = 10) {
    const site = (r: Observation) => JSON.stringify([r.uniprot_id, r.modification_type, r.protein_ptm]);
    const sites = new Map(records.map(r => [site(r), r]));
    const names = [...sites.values()].map(r => r.protein_ptm);
    const series: Series[] = [...sites].slice(0, limit).map(([id, r]) => ({
        id,
        label: names.filter(n => n === r.protein_ptm).length > 1
            ? `${r.protein_ptm} (${r.uniprot_id}, ${r.modification_type})` : r.protein_ptm,
    }));

    const shown = records.filter(r => series.some(s => s.id === site(r)));
    const points = new Map<number, Point>();
    for (const r of shown) {
        const point = points.get(r.time_value) ?? {time: r.time_value, values: {}};
        point.values[site(r)] = r.log2fc;
        points.set(r.time_value, point);
    }
    return {
        series,
        points: [...points.values()].sort((a, b) => a.time - b.time),
        unit: records[0]?.time_unit ?? '',
        totalSeries: sites.size,
        shownValues: shown.length,
        imputedValues: shown.filter(r => r.is_imputed).length,
    };
}
