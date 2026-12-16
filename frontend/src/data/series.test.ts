// All names and values are invented.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {defaultStudy, studyLabel, toChart, type Observation, type Study} from './series.ts';

const study = (id: number, name: string | null): Study =>
    ({id, name, condition: 'invented', disease_doid: 'Unknown', metadata: {}});
const value = (gene: string, time: number, log2fc: number, more: Partial<Observation> = {}): Observation => ({
    protein_ptm: `${gene}_Y10`, uniprot_id: `SYN_${gene}`, modification_type: 'Phosphorylation', time_value: time,
    time_unit: 'hours', log2fc, is_imputed: false, ...more,
});

test('the study stored last is shown first', () => {
    assert.equal(defaultStudy([study(1, 'a'), study(7, 'b'), study(3, 'c')])?.id, 7);
    assert.equal(defaultStudy([]), undefined);
});

test('a study without a name still has a label', () => {
    assert.equal(studyLabel(study(4, 'Synthetic2026_demo: invented')), 'Synthetic2026_demo: invented');
    assert.equal(studyLabel(study(4, null)), 'Study 4');
});

test('records become one point per time, in order, with a value per site', () => {
    const chart = toChart([value('GENEA', 2, 2), value('GENEB', 0.5, -1), value('GENEA', 0.5, 3)]);
    const [a, b] = chart.series;
    assert.deepEqual([a.label, b.label], ['GENEA_Y10', 'GENEB_Y10']);
    assert.deepEqual(chart.points, [
        {time: 0.5, values: {[a.id]: 3, [b.id]: -1}},
        {time: 2, values: {[a.id]: 2}},          // no value for GENEB: a gap, not a zero
    ]);
    assert.equal(chart.unit, 'hours');
});

test('two sites with the same name stay apart', () => {
    const chart = toChart([value('GENEA', 1, 1), value('GENEA', 1, 2, {modification_type: 'Acetylation'})]);
    assert.deepEqual(chart.series.map(s => s.label),
        ['GENEA_Y10 (SYN_GENEA, Phosphorylation)', 'GENEA_Y10 (SYN_GENEA, Acetylation)']);
    assert.deepEqual(Object.values(chart.points[0].values), [1, 2]);
});

test('imputed values and sites that are left out are counted', () => {
    const many = Array.from({length: 12}, (_, i) => value(`GENE${i}`, 1, i, {is_imputed: i < 2}));
    const chart = toChart(many, 10);
    assert.equal(chart.series.length, 10);
    assert.equal(chart.totalSeries, 12);
    assert.deepEqual([chart.shownValues, chart.imputedValues], [10, 2]);
});

test('no records give an empty chart', () => {
    assert.deepEqual(toChart([]).points, []);
});
