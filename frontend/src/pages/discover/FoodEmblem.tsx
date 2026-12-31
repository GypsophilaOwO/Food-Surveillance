// Small category illustrations. They represent the filter, never an individual product.
const emblems = {
  carton: <g stroke="#174d42" strokeWidth="2" transform="rotate(-8 45 36)">
    <ellipse fill="#275342" opacity=".14" stroke="none" cx="46" cy="63" rx="34" ry="5" transform="rotate(8 45 36)" />
    <path d="M31 7h31v9l7 12v34H23V27l8-11Z" fill="#fff8dc"/>
    <path d="M31 7h31v9H31Z" fill="#ffac6c" />
    <path d="M54 28 62 16l7 12v34H54Z" fill="#f38b4e"/>
    <path fill="#78c9a4" d="M23 28h31v34H23Z"/>
    <path d="M26 23h31M32 11h28" strokeWidth="1.5"/>
    <rect x="28" y="35" width="21" height="19" fill="white" stroke="none" rx="2" />
    <path d="M31 39v11m3-11v11m4-11v11m2-11v11m3-11v11m3-11v11" strokeWidth="1.5" />
    <path d="M59 36h5m-5 5h5m-5 5h5" />
    <circle cx="65" cy="53" r="12" fill="#ffbc46"/>
    <path d="M65 43Q56 46 55 50" stroke="#ffebae"/>
    <path d="M64 42q-2-11 12-10-2 11-12 10Z" fill="#5cab68"/>
    <path d="M59 37q4 2 5 5" />
    <path d="M16 13v10m-5-5h10M77 14v6m-3-3h6" stroke="#df682c"/>
  </g>,
  bowl: <g stroke="#164e42" strokeWidth="2">
    <ellipse fill="#325748" opacity=".13" stroke="none" cx="45" cy="63" rx="29" ry="4"/>
    <path d="M33 40Q48 20 75 7m-37 33Q61 26 81 18" stroke="#a15a32" strokeWidth="3"/>
    <path fill="#8fcd69" d="M18 39Q4 29 16 22q-2-11 10-7 12-4 11 16l-5 9Z"/>
    <path d="m23 24 8 14-8-4" />
    <path d="M26 39q-3-15 10-14 5-13 18-2 12-5 14 15Z" fill="#fffbea" />
    <circle cx="42" cy="33" r="8" fill="#ffbc3b"/>
    <circle cx="64" cy="33" r="9" fill="#fa8057"/>
    <path d="M29 58h32v5H29Z" fill="#137b66"/>
    <path d="M10 35h70Q74 60 45 60T10 35Z" fill="#72c9b0"/>
    <path d="M14 42h62M26 48q5 4 13 5" stroke="#fff7d4" strokeWidth="3"/>
  </g>,
  peanut: <g transform="rotate(-32 45 36)" stroke="#874925">
    <path fill="#efb258" d="M8 33c0-13 9-18 21-17 7 1 11 6 18 5 9-1 17-7 25-2 13 6 12 27-2 32-10 4-15-3-24-2-7 0-14 7-24 4Q7 50 8 33Z"/>
    <path d="M11 30Q24 19 39 27T64 26M12 38Q21 31 34 34T55 36L77 30M20 48Q27 41 39 42T60 43L76 40M22 21Q15 33 24 48M31 21Q24 35 34 48M42 26Q37 35 45 45M55 24Q49 36 57 45M66 22Q60 33 68 47" opacity=".6" strokeWidth="1.65"/>
    <path fill="#c45c38" d="M52 56q7-11 22-3c9 5-4 15-15 13q-11-1-7-10Z"/><path d="M57 57q4-4 10-2" stroke="#ffd58f"/>
  </g>,
  salt: <g transform="rotate(23 45 34)" stroke="#315677">
    <path d="M31 22l-6 35q-1 5 5 5h31q6 0 5-5l-6-35Z" fill="#a8d7ec"/>
    <path d="M31 36q9-7 20-1l9-5 4 26q1 4-4 4H31q-5 0-4-4" fill="#fff" stroke="none"/>
    <path d="M30 25V15q14-15 31 0v10Z" fill="#427c9b"/><path d="M32 17h26M34 30l-3 20M37 14h1m7-3h1m6 3h1" stroke="#e5fcff"/>
    <path d="m39 44 1 1m9 5 1 1m3-9 1 1" />
  </g>,
  cake: <g stroke="#993f39">
    <path d="M14 34 72 22Q80 33 75 54L14 60Z" fill="#ffc975"/>
    <path d="m14 44 63-7v7L14 51Z" fill="#e97169"/>
    <path d="M14 34 56 12q16 3 20 15v6l-9 1q-4 11-9 1l-10 1q-7 12-12 1l-22 4Z" fill="#fff7ec"/>
    <circle cx="51" cy="19" r="8" fill="#e35546"/><path d="M52 14Q52 5 63 4" stroke="#3c8052"/>
    <path d="m25 55 5-1m30-6 5-1" stroke="#fff3cf"/>
  </g>,
  fish: <g stroke="#285c59" transform="rotate(-12 45 36)">
    <path d="M23 34Q50-4 82 36q-29 34-59 2L9 50q5-12 0-26Z" fill="#65c2b0"/>
    <path d="M28 39q26 2 53-3-23 32-53 3Z" fill="#fcf4c5" stroke="none"/>
    <path d="M56 20q-8 15 1 30M34 30q4 5 0 8m8-11q6 6 0 10m-4 4 4 3"/>
    <circle cx="67" cy="32" r="2.5" fill="#194c47"/>
    <path d="M61 11q6-10 10 0-4 6-10 0Z" fill="#fff"/>
  </g>,
  bottle: <g stroke="#784528" transform="rotate(-17 45 36)">
    <path d="M39 9h13v13c0 7 8 7 8 16v21q0 5-5 5H36q-5 0-5-5V38c0-9 8-9 8-16Z" fill="#b56934"/>
    <path d="M31 37h29v18H31Z" fill="#fff6ce"/><path d="M38 6h15v7H38Z" fill="#ce5939"/>
    <circle cx="46" cy="46" r="5" fill="#ec9962"/>
    <path d="M43 18v7l-5 7" stroke="#ffdd97"/>
  </g>,
  leaf: <g stroke="#2e663f">
    <path d="M33 51Q8 50 16 30t20-17q11-7 16 6L43 50Z" fill="#a6cd5f"/>
    <path d="M34 56C32 41 36 27 49 25q4-17 21-10 13 3 7 17 8 15-12 17-5 13-31 7Z" fill="#66ac59"/>
    <path d="m19 65 49-41m-20 5v12l14 1M27 22l5 13m27-7 11 6M31 56l1-19"/>
  </g>,
}

export function FoodEmblem({ kind }: { kind: keyof typeof emblems }) {
  return <svg aria-hidden viewBox="0 0 90 72" fill="none" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    {emblems[kind]}
  </svg>
}
