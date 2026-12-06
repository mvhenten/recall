// One palette for every page recall draws itself, on either hostname, the dashboard among them.
// Light and dark both come from prefers-color-scheme, so a page names a token and never a colour.
export const TOKENS = `:root{color-scheme:light dark;
--bg:#f5f6f8;--surface:#fff;--surface2:#edeff4;
--ink:#171a20;--dim:#5a6373;--faint:#636c7c;
--line:#e2e5eb;--line2:#d2d7e0;
--accent:#3451b2;--on-accent:#fff;
--live:#157a42;--good:#157a42;--warn:#96670a;--bad:#b3362c;
--s1:#2a78d6;--s2:#eb6834;--s3:#1baf7a;--s4:#eda100;
--bar:#8595ac;--grid:#e7eaef;--axis:#c6ccd6;
--h0:#eef1f6;--h1:#dbe9fa;--h2:#9ec5f4;--h3:#5598e7;--h4:#256abf;--h5:#0d366b;
--t-user:#3451b2;--t-project:#157a62;--t-reference:#7a56c9;--t-feedback:#b4541f;
--mono:ui-monospace,"SF Mono",SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace;
--sans:system-ui,-apple-system,"Segoe UI",sans-serif}
@media (prefers-color-scheme:dark){:root{
--bg:#111318;--surface:#1a1d24;--surface2:#232733;
--ink:#e7eaf0;--dim:#9aa3b2;--faint:#868f9e;
--line:#2a2f3a;--line2:#394050;
--accent:#93aaff;--on-accent:#121419;
--live:#56c988;--good:#56c988;--warn:#d9a441;--bad:#e4766c;
--s1:#3987e5;--s2:#d95926;--s3:#199e70;--s4:#c98500;
--bar:#5c6c85;--grid:#232833;--axis:#394050;
--h0:#20242e;--h1:#182c49;--h2:#1f4572;--h3:#2a62a4;--h4:#3987e5;--h5:#9ec5f4;
--t-user:#93aaff;--t-project:#45c0a0;--t-reference:#a98ff0;--t-feedback:#e08a4e}}`;
