import re
import numpy as np
import jiwer

_norm = jiwer.Compose([jiwer.ToLowerCase(), jiwer.RemovePunctuation(), jiwer.RemoveMultipleSpaces(), jiwer.Strip()])


def normalize(t: str) -> str:
    return _norm(t or "")


def wer(reference: str, hypothesis: str) -> float:
    """Requires a human-verified reference. Empty reference is invalid, never silently 0."""
    ref = normalize(reference)
    if not ref:
        raise ValueError("Reference transcript is empty; WER is undefined")
    return float(jiwer.wer(ref, normalize(hypothesis) or ""))


def cer(reference: str, hypothesis: str) -> float:
    ref = normalize(reference)
    if not ref:
        raise ValueError("Reference transcript is empty; CER is undefined")
    return float(jiwer.cer(ref, normalize(hypothesis) or ""))


def cohens_kappa(a: list, b: list) -> float | None:
    """Cohen's kappa for two raters over the same items. None if undefined."""
    if len(a) != len(b) or not a:
        raise ValueError("Rater lists must be non-empty and equal length")
    n = len(a)
    labels = sorted(set(a) | set(b))
    po = sum(x == y for x, y in zip(a, b)) / n
    pe = sum((a.count(l) / n) * (b.count(l) / n) for l in labels)
    if pe == 1:
        return None
    return float((po - pe) / (1 - pe))


def paired_bootstrap_ci(deltas, n_boot: int = 2000, alpha: float = 0.05, seed: int = 0):
    d = np.asarray(deltas, dtype=float)
    rng = np.random.default_rng(seed)
    means = np.array([rng.choice(d, size=len(d), replace=True).mean() for _ in range(n_boot)])
    return float(np.percentile(means, 100 * alpha / 2)), float(np.percentile(means, 100 * (1 - alpha / 2)))


def compare_runs(base: list[dict], cand: list[dict], wer_threshold=0.02, latency_threshold_pct=20.0,
                 failure_threshold=0.05, min_samples=5, seed=0) -> dict:
    """base/cand: dicts with sample_id, wer, latency_ms, failed. Pairs on sample_id.
    A WER regression requires BOTH mean delta > threshold AND bootstrap CI lower bound > 0,
    so small random differences are not flagged."""
    b = {r["sample_id"]: r for r in base}
    c = {r["sample_id"]: r for r in cand}
    common = sorted(set(b) & set(c))
    ok = [s for s in common if not b[s]["failed"] and not c[s]["failed"] and b[s]["wer"] is not None and c[s]["wer"] is not None]
    out = {"n_common": len(common), "n_scored": len(ok), "alerts": [], "is_regression": False}
    if len(ok) < min_samples:
        out["alerts"].append(f"Only {len(ok)} paired scored samples (<{min_samples}); no regression verdict.")
        out["verdict"] = "insufficient_data"
        return out
    deltas = [c[s]["wer"] - b[s]["wer"] for s in ok]
    lo, hi = paired_bootstrap_ci(deltas, seed=seed)
    mean_delta = float(np.mean(deltas))
    out["wer"] = {"baseline_mean": float(np.mean([b[s]["wer"] for s in ok])),
                  "candidate_mean": float(np.mean([c[s]["wer"] for s in ok])),
                  "mean_delta": mean_delta, "ci95": [lo, hi], "threshold": wer_threshold}
    if mean_delta > wer_threshold and lo > 0:
        out["alerts"].append(f"WER worsened by {mean_delta:.3f} (95% CI {lo:.3f}..{hi:.3f}) > threshold {wer_threshold}")
    bl = [b[s]["latency_ms"] for s in common if b[s]["latency_ms"] is not None]
    cl = [c[s]["latency_ms"] for s in common if c[s]["latency_ms"] is not None]
    if bl and cl:
        pct = 100 * (np.mean(cl) - np.mean(bl)) / max(np.mean(bl), 1e-9)
        out["latency"] = {"baseline_mean_ms": float(np.mean(bl)), "candidate_mean_ms": float(np.mean(cl)), "pct_change": float(pct)}
        if pct > latency_threshold_pct:
            out["alerts"].append(f"Mean latency up {pct:.1f}% (> {latency_threshold_pct}%)")
    bf = sum(b[s]["failed"] for s in common) / len(common)
    cf = sum(c[s]["failed"] for s in common) / len(common)
    out["failure_rate"] = {"baseline": bf, "candidate": cf}
    if cf - bf > failure_threshold:
        out["alerts"].append(f"Failure rate up from {bf:.2%} to {cf:.2%}")
    out["is_regression"] = bool(out["alerts"])
    out["verdict"] = "regression" if out["is_regression"] else "no_regression"
    return out
