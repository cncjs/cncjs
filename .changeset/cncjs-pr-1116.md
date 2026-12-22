---
"cncjs": patch
---

fix(Grbl): wait for the hold to complete before a force stop resets

If Grbl took longer than 500 ms to complete the feed hold, Stop could leave the
machine in Hold, or raise `ALARM:3` and lose the machine position. Stop now
waits up to 5 more seconds for the hold to complete before it resets. If the
machine is still moving after that, Stop does not reset Grbl and tells the
operator in the Console to press Feedhold, then Reset once it stops.
