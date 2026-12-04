# Real card-slinger acceptance checklist

Record phone model, OS, browser version, camera resolution, lighting, stability threshold, motion threshold, and ambient temperature. Run separately on Android Chrome and iPhone Safari. Clear only expendable test batches after checking exports.

## Setup and permissions

- [ ] Open a trusted HTTPS root URL. First load and cache the complete production build online.
- [ ] Open the app: confirm that the native camera request/preview opens automatically before scanning. If the browser requires a gesture, tap Enable camera. Verify no photos are taken before Start scanning or Take photo.
- [ ] Leave the preview open for at least five seconds over an empty surface, then tap Start scanning. Leave it untouched for five more seconds: no photo, ding, or green countdown should appear. Repeat with a printed playmat, small lighting changes, Flip Interface, and the highest movement tolerance. Place a card afterward and confirm the green bar and capture work normally.
- [ ] Start Auto with a card already visible. Confirm it waits, then lift the card, briefly show the empty surface, and replace it in the same position. Confirm one photo is taken. Repeat after a new batch, switching camera, and changing from Manual to Auto; verify no duplicate of the last manual photo.
- [ ] Deny camera permission; confirm an actionable message. Allow Camera in browser site settings, tap Enable camera again, and verify rear camera selection.
- [ ] Open inside an embedded/in-app browser that blocks camera access. Verify an actionable message and the direct Safari/Chrome link. Repeat in the full mobile browser.
- [ ] With storage loading slowly or unavailable, Enable camera must still request permission and show the preview. Capturing remains disabled until persistent storage is ready.
- [ ] Check preview framing: all corners visible with a margin, approximately centered, no hands or slinger edges forming a competing card-like rectangle.
- [ ] Verify portrait/landscape orientations; rotation resets motion analysis without automatically pausing the session.
- [ ] Test available camera selection, zoom, torch, and locks. Unsupported controls should be absent or report an error without losing images.
- [ ] Tap Start/Take photo and test volume/mute. Check three distinct sounds: success ding, low error buzz, and completion alarm. Audio before any user interaction may be blocked by the browser.
- [ ] Test the 1–3× zoom slider in both modes. Saved framing must match the preview and preserve native pixel quality. Adjusting zoom must not trigger an extra Auto photo.
- [ ] Tap the visible batch name/pencil, save a new name before the first photo, rename during scanning, and reload. The scanner and ZIP dialog must show the same persisted name.
- [ ] Toggle light/dark through Menu → Settings; reload to confirm persistence. Dark mode must use pure black and neutral gray surfaces. Check contrast and controls in both modes.
- [ ] Turn on Flip Interface and hold the phone upside down. Capture a card in Auto and Manual and compare the preview, Gallery, and exported JPEG orientation. Use the scanner controls, scroll Settings, and try swiping and panning in the Gallery. Reload and turn the setting off again.
- [ ] Settings should show Dark mode, Wait before each photo, Sounds, and Volume. The Card Slinger and Newest first toggles should be absent. Gallery viewing must show newest scans first, while ZIP entries retain capture order, regardless of older saved gallery preferences. Open Advanced settings to find photo/camera controls. Confirm the descriptions are clear and Done is always reachable on a small screen.
- [ ] At 320, 375, 390, and 430 px widths, verify the scanner is horizontally centered and its Start/Pause control fits on screen. No sidebar, bottom navigation, batch panel, or recent-card thumbnails should be visible until opened from Menu.

## Motion and framing

- [ ] Test the green bar at 10 ms and 1 second. At 1 second, check that the fill progresses from left to right. Movement should clear it. Hold the card still and check for exactly one photo.
- [ ] In Manual, wait over a stationary card: zero automatic photos. Each Take photo tap requests one photo, subject only to raw storage and remaining batch capacity.
- [ ] Switch Auto/Manual while active. Keep the same preview and batch, with no extra stationary duplicate.
- [ ] Slide in a card and hold still. Check for one ding and one JPEG with the same framing as the preview.
- [ ] Leave it stationary for 30 seconds: no duplicate scans.
- [ ] After scanning a card, repeatedly dim/restore the light and trigger autofocus without moving it. Confirm the same card is not photographed again after detail returns. Repeat at a 10 ms delay, on white/black surfaces, and with Flip Interface. A single disturbed frame must not arm a photo. Then confirm removal/replacement and a two-frame hand/card transition still allow identical cards to scan.
- [ ] Set Ignore small movements to 95. Leave a scanned card still on white and black surfaces in low light with slight camera vibration: no repeated photos. Try an empty surface too. A clear new placement must still scan, including identical artwork; lower tolerance if a subtle placement is deliberately being ignored.
- [ ] Remove a scanned card, leave the bare surface visible longer than the photo delay, then place another card. Confirm the empty surface is never photographed and the replacement scans after it settles.
- [ ] Stack successive cards, then switch between stacking and removal within the same batch at movement tolerance 90. Confirm one photo per settled placement and no repeated stationary photo. Repeat after loading an older browser preference with Card Slinger turned off; both methods must still work.
- [ ] Stack identical illustrated cards while printed artwork stays visible throughout the slide, without a hand/empty gap. Repeat on white and black backgrounds, with Flip Interface on/off and at tolerance 95. Test a quick placement as well as a slower slide. Confirm exactly one image per card, including during slow saving, and no repeat when the final card stays still. Include silver/white borders and cards with sparse text and smooth artwork.
- [ ] Remove the card and leave the bare surface visible for at least two camera frames. Check that Auto waits for the next card to settle. Repeat with Flip Interface on and a light shadow on the surface.
- [ ] Repeat with two or more identical-artwork cards on both white and black surfaces, with Flip Interface on and off. Test a small card in the preview, stacking with only a brief hand/card transition, a short removal, and a slow slide. Repeat at movement tolerance 100. Count physical cards against saved images, then leave the final card still under changing illumination and verify there are no duplicates. Inspect white/silver-on-white and dark-on-black cards, including low-contrast artwork.
- [ ] Test yellow, white, silver, and dark borders; textured and holographic cards; slight rotation; mild perspective. Inspect corners at full resolution.
- [ ] Move a lamp or trigger autofocus. Small noise/global exposure changes should not add scans. Strong local shadows may require a higher motion threshold.
- [ ] Test slow slides, short fast slides, vibration, rapid successive feeds, and a hand crossing the view. Increase stability delay or decrease feed speed if needed.
- [ ] Capture a blank frame or partial card in Manual and confirm the JPEG is included in the batch.
- [ ] Add a retained original to an open batch. Test Save original, manual rotation, and deletion.

## Batch limits

- [ ] Select 50 and feed 50 valid cards. Verify exactly 50 stored images and 50 success dings.
- [ ] Check that the ding plays when the green bar fills and the camera takes the photo. The completion alarm follows the final saved photo.
- [ ] Tap the scan count and open a saved image from the Gallery. Swipe left and right at normal size. Pinch to zoom and swipe to pan within the photo. Zoom back out and confirm swiping browses again.
- [ ] Force the final image to fail. Batch remains incomplete; no completion alarm until the valid replacement fills its slot.
- [ ] Feed one card per second and compare the physical count with the saved photos.
- [ ] Slow a storage write and capture at least 25 photos in both Auto and Manual. Confirm capture continues beyond eight queued photos, the Taken counter increments at each shutter, the gallery count advances only as saves finish, and queued JPEGs save in order. At the batch target, further shots stop and the batch sound plays immediately.
- [ ] Confirm Taken appears to the left of the saved-image/gallery count. Pause and finish saving, then reload: Taken must remain accurate. Delete one photo, then several selected photos: both counts decrease by the number deleted. Reload and confirm both remain reduced. A cancelled or failed deletion must leave both counts unchanged. Start a fresh batch: both counts reset. A failure before copying a frame must not increase Taken; an encoding failure after the shutter must.

- [ ] Pause while saving. Confirm that the save finishes and new capture waits for Resume.
- [ ] Resume over the same stationary card: no duplicate. Explicit capture is available if needed.
- [ ] Open the gallery while scanning: camera and detector should continue. Editing remains disabled until capture is paused and the current save finishes.
- [ ] Delete an image from a complete batch. Count falls by one, scanner stays paused, explicit Resume can refill the batch.

## Persistence, export, and recovery

- [ ] Download a partial batch, then a completed batch. Unzip and check exact file count, valid JPEG decoding, camera frame dimensions, sequential filenames without gaps, and physical order.
- [ ] Confirm rotated/deleted images are reflected in the next ZIP. Download never clears saved data.
- [ ] In Export ZIP, confirm the current batch's filename is displayed without a name-editing field. Download must use that name without renaming the batch. Rename through the batch-name button above the camera, then export again and confirm the new name is used. Photo filenames retain their capture timestamps.
- [ ] After Download ZIP, check that Start a fresh batch? appears. Keep batch should preserve every photo. Delete & start new should clear the batch only after confirmation.
- [ ] Reload after saved scans; verify recovery and no automatic stationary recapture.
- [ ] Upgrade an earlier batch with queued originals and check that the original JPEGs are recovered without duplicates.
- [ ] Switch apps, switch browser tabs, move focus to another window, and lock the device. Check that camera use stops and the camera indicator clears. On return, check that the scanner reconnects and resumes an active scan with the batch intact. Try again after using Stop camera and after denying permission.
- [ ] Simulate near-full storage in a disposable profile. Failed storage must not increment count, and raw originals must remain available in session for saving. Do not close the page until saved.
- [ ] While storage is unavailable, keep the session active but apply capture backpressure. Once storage recovers, retry retained snapshots automatically without taking duplicate photos.

- [ ] Check that optional camera capability and device enumeration failures leave the preview active.
- [ ] Force a ZIP generation error; saved images remain available for another export.
- [ ] Resize a batch with saved photos. A size below the saved count must be rejected. Increase a completed batch and resume scanning into the same batch.
- [ ] Clear a test batch through the explicit confirmation. The new batch starts at image 0001 and reuses the previous custom name after reload. Clear the name to restore automatic batch numbering.

- [ ] Under LED/fluorescent light and while toggling the flashlight, confirm a visibly clear, stationary card progresses past Focusing and completes the green countdown. Repeat with Flip Interface. Deliberately blur the card after a clear frame or move the camera's focus, then verify the shutter waits for sharpness to recover. Focus remains automatic; no manual focus slider or lock is required.
- [ ] Pause and use Reset settings. Restore defaults, keep the batch name and every saved photo, and verify the reset survives reload.

## Performance and offline

- [ ] Select each Photo quality option and compare the sizes of new JPEGs. Check that Less and More label the ends of the movement slider.
- [ ] Run for 10–15 minutes. Check heat, battery use, frame gaps, memory, and responsiveness. Lower camera resolution or feed speed if the device cannot keep up.
- [ ] After production service worker is active, close/reopen the site in airplane mode and scan/export. Fonts, gallery, and ZIP should work without network.
- [ ] Install on Android and through iOS Add to Home Screen. Repeat camera/sound/offline tests in installed mode.
- [ ] Publish an update while scanning. It must not force a reload or interrupt capture. Once the new assets are cached, pause and refresh to see the updated interface without closing every app tab.

For each run record: physical card count, accepted count, failures, false positives, duplicates, missed movements, elapsed active scanning time, and export verification. Accept the setup only after 50-card runs with zero missed/duplicate/count/order errors. Accuracy takes priority over a faster feed rate.
