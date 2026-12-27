---
"cncjs": patch
---

fix(server): resolve a variable used as a key in expressions

G-code expressions can now use a variable as an index or key, such as `[offsets[i]]`.
