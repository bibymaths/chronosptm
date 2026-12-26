# Citing a snapshot

Each atlas snapshot is a GitHub release named `atlas-YYYY-MM-DD`. Its files:

| file | what it is |
|---|---|
| `atlas-YYYY-MM-DD.tar.gz` | the snapshot: every file the site reads |
| `atlas.json` | the snapshot's manifest: sources and their versions, counts, licences, what was left out and why, what did not join, and every file with its size and sha256 |
| `CITATION.cff` | how to cite the snapshot |
| `zenodo.json` | the snapshot's Zenodo metadata (`.zenodo.json` inside the archive; GitHub does not keep a leading dot in an asset name) |
| `NOTES.md` | the release notes, written from `atlas.json` |
| `SHA256SUMS` | the sha256 of each of the files above |

## What to cite

Cite the snapshot **and** every study whose data you use. The snapshot is a compilation. Each study, run, network
and figure in it keeps its own licence, which the site shows next to it and `atlas.json` lists under `licences`.

The snapshot's `CITATION.cff` gives:

- the snapshot's name as its version, and the date in its name as its release date;
- the authors of ChronosPTM, as in this repository's `CITATION.cff`;
- each study's DOI as an identifier.

It states a licence only when every licence in the snapshot is an SPDX id. Its `.zenodo.json` states one only when
the whole snapshot has a single licence. Otherwise the field is left out on purpose, and the note says why: the atlas
never invents a licence. Choose one on Zenodo by hand, in line with the licences listed.

The CSV that the Explorer exports starts with lines that name the snapshot, the kinds of value, the study with its
citation or source, DOI and licence, the run's licence, and the sha256 of each data file the values came from.

## Checking a snapshot

```bash
gh release download atlas-YYYY-MM-DD --repo bibymaths/chronosptm --dir atlas-YYYY-MM-DD
cd atlas-YYYY-MM-DD && sha256sum -c SHA256SUMS
tar -xzf atlas-YYYY-MM-DD.tar.gz
python3 <chronosptm>/atlas/build/verify.py atlas-YYYY-MM-DD    # every file against atlas.json
```

`verify.py` needs only Python's standard library. It fails on any missing, changed or unlisted file.
