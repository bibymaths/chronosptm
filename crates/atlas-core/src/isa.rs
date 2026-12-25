//! The instruction sets and their detection.

/// An instruction set the kernels can run on. Every one gives the same bits as [`Isa::Scalar`].
///
/// AVX2 and NEON are detected at run time (once, cached). wasm has no run-time detection: simd128 and relaxed SIMD
/// exist only in a module built with `-C target-feature=+simd128` (and `+relaxed-simd`), and such a module does
/// not validate on an engine without them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Isa {
    /// Portable one-candidate-at-a-time reference; always available.
    Scalar,
    /// x86-64 AVX2, one `__m256` of 8 lanes (no FMA).
    Avx2,
    /// aarch64 NEON, two `float32x4_t`.
    Neon,
    /// wasm32 simd128, two `v128`.
    Simd128,
    /// wasm32 relaxed SIMD, two `v128` (relaxed min/max only on checked inputs).
    Relaxed,
}

impl Isa {
    /// Every instruction set, in code order.
    pub const ALL: [Isa; 5] = [
        Isa::Scalar,
        Isa::Avx2,
        Isa::Neon,
        Isa::Simd128,
        Isa::Relaxed,
    ];

    /// Lower-case name: `scalar`, `avx2`, `neon`, `simd128`, `relaxed`.
    pub fn name(self) -> &'static str {
        match self {
            Isa::Scalar => "scalar",
            Isa::Avx2 => "avx2",
            Isa::Neon => "neon",
            Isa::Simd128 => "simd128",
            Isa::Relaxed => "relaxed",
        }
    }

    /// The instruction set named `name` (as [`Isa::name`]).
    pub fn from_name(name: &str) -> Option<Isa> {
        Isa::ALL.into_iter().find(|i| i.name() == name)
    }

    /// Numeric code of the wasm ABI: 0 scalar, 1 avx2, 2 neon, 3 simd128, 4 relaxed.
    pub fn code(self) -> u32 {
        self as u32
    }

    /// The instruction set with this [`Isa::code`].
    pub fn from_code(code: u32) -> Option<Isa> {
        Isa::ALL.get(code as usize).copied()
    }

    /// Whether this instruction set can run here.
    pub fn is_available(self) -> bool {
        match self {
            Isa::Scalar => true,
            Isa::Avx2 => avx2_available(),
            Isa::Neon => neon_available(),
            Isa::Simd128 => cfg!(all(target_arch = "wasm32", target_feature = "simd128")),
            Isa::Relaxed => cfg!(all(
                target_arch = "wasm32",
                target_feature = "simd128",
                target_feature = "relaxed-simd"
            )),
        }
    }

    /// The instruction sets available here, `Scalar` first.
    pub fn available() -> Vec<Isa> {
        Isa::ALL.into_iter().filter(|i| i.is_available()).collect()
    }

    /// The fastest available instruction set: relaxed, simd128, AVX2 or NEON when present, else scalar.
    pub fn detect_best() -> Isa {
        [Isa::Relaxed, Isa::Simd128, Isa::Avx2, Isa::Neon]
            .into_iter()
            .find(|i| i.is_available())
            .unwrap_or(Isa::Scalar)
    }
}

impl std::fmt::Display for Isa {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.name())
    }
}

fn avx2_available() -> bool {
    #[cfg(target_arch = "x86_64")]
    {
        crate::lanes::avx2::Avx2::detect().is_some()
    }
    #[cfg(not(target_arch = "x86_64"))]
    {
        false
    }
}

fn neon_available() -> bool {
    #[cfg(target_arch = "aarch64")]
    {
        crate::lanes::neon::Neon::detect().is_some()
    }
    #[cfg(not(target_arch = "aarch64"))]
    {
        false
    }
}
