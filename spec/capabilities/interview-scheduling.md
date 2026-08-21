# Capability: Interview Scheduling

## What It Does
Sends shortlisted candidates a Calendly booking link and syncs their bookings back, moving the
application to interview-scheduled with the booked slot recorded.

## Inputs
| Input | Type | Source | Required |
|---|---|---|---|
| Selected shortlisted applications | list of ids | Queue / pipeline multi-select | Yes |
| Booking link | text | Role override, else configuration | Yes |
| Scheduled events since the watermark | records | Calendly | Yes |
| Invitee details per event | records | Calendly | Yes |
| Sync trigger | schedule / manual | Scheduler, Ops | Yes |

## Outputs
| Output | Type | Destination |
|---|---|---|
| Outbound invite messages containing the booking link | emails | Gmail (via batch actions) |
| Stage change to shortlisted, then to interview-scheduled | records | Stage events |
| Booking records (slot, join URL, invitee, status) | records | Database |
| Cancellation flag | flag | Stalled view |
| Unmatched bookings | records | Ops |

## External Calls
| System | Operation | On Failure |
|---|---|---|
| Calendly | List scheduled events for the user since the watermark | Retry, then a retryable item; the watermark does not advance |
| Calendly | Fetch invitees for an event | Retry, then a retryable item; the event is retried next sync |
| Gmail | Send the invite (see batch actions) | See batch actions |

## Business Rules
- Bookings are **polled**, not received by webhook — the app has no public endpoint locally,
  and a delay of up to half an hour is acceptable.
- A booking is matched to an application by invitee email, then by the tracking parameter on
  the link that was sent. An unmatched booking is stored and surfaced, never discarded.
- A new active booking moves the application to interview-scheduled with a system actor and
  records the exact start and end time, the join URL, and the invitee.
- A **cancellation does not silently move the application backwards.** The booking is marked
  cancelled and the application is flagged on the stalled view as "interview cancelled, not
  rebooked".
- A rebooking replaces the displayed slot; both booking records are retained.
- The invite is sent from the team's hiring address like every outbound message
  (`batch-actions-and-outbound`), so a candidate replying about timing reaches the team
  rather than one person who may be away.
- A shortlisted candidate who never books is surfaced on the stalled view — the system does
  **not** chase them.

## Success Criteria
- [ ] Sending the booking link to a shortlisted candidate moves them to shortlisted and the
      sent email contains the configured booking URL.
- [ ] Booking a real slot on the Calendly event and running the sync moves exactly that
      application to interview-scheduled and stores the start time matching the booking.
- [ ] Running the sync twice creates no duplicate booking records (the Calendly event URI is
      unique).
- [ ] Cancelling the booking marks it cancelled, leaves the application in interview-scheduled,
      and makes it appear on the stalled view with the cancellation reason.
- [ ] A booking made by an email address not on any candidate is stored and appears in Ops as
      unmatched.
- [ ] The dossier shows the booked slot rendered in the configured timezone.
