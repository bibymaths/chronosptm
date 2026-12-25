// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/transforms/residuals.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
// Copied from kinopt-vis src/lib/transforms/residuals.ts (883f7c7), BSD-3-Clause; pooledAcf added here.
/** Residual diagnostics: autocorrelation with a Bartlett band (as statsmodels' acf / plot_acf), normal quantiles. */

/** Inverse standard normal CDF (Acklam's rational approximation, refined by one Halley step; |error| < 1e-14). */
export function normInv(p: number): number {
  if (!(p > 0 && p < 1)) return p === 0 ? -Infinity : p === 1 ? Infinity : NaN
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239]
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1]
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783]
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416]
  const pl = 0.02425
  let x: number
  if (p < pl) {
    const q = Math.sqrt(-2 * Math.log(p))
    x = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
  } else if (p <= 1 - pl) {
    const q = p - 0.5
    const r = q * q
    x = ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
  } else {
    const q = Math.sqrt(-2 * Math.log(1 - p))
    x = -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
  }
  // one Halley step on Φ(x) − p
  const e = 0.5 * erfc(-x / Math.SQRT2) - p
  const u = e * Math.sqrt(2 * Math.PI) * Math.exp((x * x) / 2)
  return x - u / (1 + (x * u) / 2)
}

/**
 * Complementary error function to ~1e-15 relative: Maclaurin series of erf for |x| < 3, Lentz continued fraction of
 * erfc beyond (used by normInv's refinement step).
 */
export function erfc(x: number): number {
  if (Number.isNaN(x)) return NaN
  const z = Math.abs(x)
  let r: number
  if (z < 3) {
    // erf(z) = 2/√π Σ (−1)^n z^(2n+1) / (n! (2n+1))
    let term = z, sum = z
    for (let n = 1; n < 200; n++) {
      term *= (-z * z) / n
      const add = term / (2 * n + 1)
      sum += add
      if (Math.abs(add) < 1e-17 * Math.abs(sum)) break
    }
    r = 1 - (2 / Math.sqrt(Math.PI)) * sum
  } else {
    // erfc(z) = exp(−z²)/√π · 1/(z + 1/2/(z + 1/(z + 3/2/(z + …)))), modified Lentz
    const tiny = 1e-300
    let f = z, C = z, D = 0
    for (let n = 1; n < 500; n++) {
      const a = n / 2
      D = z + a * D
      D = D === 0 ? tiny : D
      C = z + a / C
      C = C === 0 ? tiny : C
      D = 1 / D
      const delta = C * D
      f *= delta
      if (Math.abs(delta - 1) < 1e-16) break
    }
    r = Math.exp(-z * z) / Math.sqrt(Math.PI) / f
  }
  return x >= 0 ? r : 2 - r
}

/**
 * Sample autocorrelation as statsmodels' `acf(x, nlags, fft=False)` (adjusted=False): lag k = Σ (x_t − m)(x_{t+k} − m)
 * / Σ (x_t − m)². Band: Bartlett's formula as `plot_acf(alpha)`: ±z(1 − α/2) · sqrt((1 + 2 Σ_{j<k} acf_j²) / n) for
 * k ≥ 1 (statsmodels draws it around 0).
 */
export function acf(x: number[], nlags: number, alpha = 0.03): { lag: number; acf: number; band: number }[] {
  const n = x.length
  if (n < 2) return []
  const m = x.reduce((s, v) => s + v, 0) / n
  const d = x.map((v) => v - m)
  const denom = d.reduce((s, v) => s + v * v, 0)
  const z = normInv(1 - alpha / 2)
  const out: { lag: number; acf: number; band: number }[] = []
  let cum = 0
  for (let k = 0; k <= Math.min(nlags, n - 1); k++) {
    let s = 0
    for (let t = 0; t + k < n; t++) s += d[t] * d[t + k]
    const r = denom > 0 ? s / denom : NaN
    const band = k === 0 ? 0 : z * Math.sqrt((1 + 2 * cum) / n)
    out.push({ lag: k, acf: r, band })
    if (k >= 1) cum += r * r
  }
  return out
}

/**
 * Normal Q-Q as statsmodels' `qqplot(x, line='s')` (KinOpt's plot_qqplot_residuals): sorted sample against normal
 * quantiles at plotting positions i / (n + 1) (ProbPlot's default a = 0), and the standardized line
 * y = mean + std(ddof 1) · theoretical.
 */
export function qq(x: number[]): { points: { theoretical: number; sample: number }[]; line: { slope: number; intercept: number } } {
  const s = [...x].filter(Number.isFinite).sort((a, b) => a - b)
  const n = s.length
  const m = n ? s.reduce((a, v) => a + v, 0) / n : NaN
  const sd = n > 1 ? Math.sqrt(s.reduce((a, v) => a + (v - m) ** 2, 0) / (n - 1)) : NaN
  return { points: s.map((v, i) => ({ theoretical: normInv((i + 1) / (n + 1)), sample: v })), line: { slope: sd, intercept: m } }
}

/**
 * Autocorrelation pooled over several series in time order, residuals not demeaned (they are
 * deviations from the model): lag k = Σ_s Σ_t e_t e_{t+k} / Σ_s Σ_t e_t², PhosKinTime's
 * lag1_autocorrelation at k = 1 (KNOWN_ISSUES N36). A lag is one step of the (irregular) time grid.
 */
export function pooledAcf(series: number[][], nlags: number): { lag: number; acf: number; pairs: number }[] {
  const den = series.reduce((s, e) => s + e.reduce((a, v) => a + v * v, 0), 0)
  const out: { lag: number; acf: number; pairs: number }[] = []
  for (let k = 1; k <= nlags; k++) {
    let num = 0, pairs = 0
    for (const e of series)
      for (let t = 0; t + k < e.length; t++) {
        num += e[t] * e[t + k]
        pairs++
      }
    if (pairs) out.push({ lag: k, acf: den > 0 ? num / den : NaN, pairs })
  }
  return out
}
