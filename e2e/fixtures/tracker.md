# The tracker

The tracker asks a fixed list of public websites one question every day.

## How a host is checked

The tracker decides that a website supports post-quantum key exchange when its TLS handshake completes with a hybrid group. The scanner offers only hybrid post-quantum groups, so a finished handshake is the proof.

If the host answers and refuses every hybrid group, it is counted as classical. A host that cannot be reached has no answer for that day.

## What it costs

Nothing is charged for the daily scan. The scan runs on a free scheduled job once a day.

| Host | Result |
|---|---|
| a.example | post-quantum |
