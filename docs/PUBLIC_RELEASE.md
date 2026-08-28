# Public release and verification

Original project: autumn 2025, about one month, according to the project owner.
Portfolio maintenance: August 2026. The maintenance work below is not presented
as part of the original month of development.

## Changes from the supplied archive

- Kept the main `twitch-challenges` source tree; excluded its duplicate copy,
  installed dependencies, IDE files and private session archive.
- Removed embedded credentials and account-specific defaults. All integrations
  are disabled until enabled through the local environment. `.env.example`
  contains empty credential fields; `.env` and archives are gitignored.
- Bound the server to loopback, checked Host/Origin for HTTP and WebSocket,
  required JSON for mutation requests and limited JSON bodies to 16 KB.
- Replaced dynamic overlay HTML interpolation with text nodes.
- Corrected timestamps to ISO format and mapped unsupported COMET approvals to CHAT.
- Bounded the pending serial-command buffer; used relative Windows helper paths.
- Avoided logging raw donation API responses, donation identifiers or credentials.
- Added offline demo input, simulated LED command history, regression tests and CI.
- Updated compatible dependency versions after the npm audit findings.
- Added neutral Word documentation and cropped historical video frames.

The supplied `sketch_jan16a.ino` is included as `firmware/twitch_led/twitch_led.ino`
with identical bytes. SHA-256:
`3b047d4327a9cca944fe4aa50b1f403408782dbff353f410c5840788403f4106`.

## Verification on 2026-08-28

- `npm run check`: passed.
- `npm test`: 9/9 passed using synthetic input; no live service or serial device.
- `npm audit`: zero known vulnerabilities after compatible updates.
- Browser smoke check: submitted a synthetic challenge, approved it, started it,
  and confirmed its text on the OBS overlay; no overlay console errors observed.
- Confirmed that a synthetic challenge containing HTML tags appeared as literal
  text on the overlay, without interpreting those tags as markup.
- DOCX and binary Word 97 DOC: six pages each rendered and visually inspected,
  including all three video frames.

The CI workflow repeats syntax and offline tests. A local pass does not by itself
prove a remote CI run passed. No fresh live Twitch/Donatello connection, firmware
compilation, flashing or physical device test was performed. Historical video
evidence is documented separately in MEDIA_INDEX.md.

See README.md for the local-only security boundary and prototype limitations.
Credential removal is not revocation: the account owner should rotate any
previously shared credentials. No original credentials were used in testing.
