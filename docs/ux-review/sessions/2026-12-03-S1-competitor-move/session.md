# Session: S1-competitor-move

- Recorded: 2026-12-03, 13:23 long, from `Screen Recording 2026-12-03 at 16.49.11.mov`
- Job: A competitor shipped something. What changed and does it matter to us?
- Insight wanted: One-paragraph 'so what' I can paste to Slack
- 7 screen changes, 139 transcript lines, 0 tagged moments

## Tagged moments

_None. Say friction / lost / expected / insight / noise / wish while recording to tag a moment._

## Findings (tagged by Claude from the transcript; no spoken tags in this session)

Outcome: **insight not reached.** "I'm still not getting the image of what has changed across all competitors" (11:38).

| Time | Tag | Screen | What happened | Frame |
|---|---|---|---|---|
| [00:25](#say-t-0025) | friction | dataset.files | Web capture has no preview | [frame](frames/at-0020.jpg) |
| [01:08](#say-t-0108) | wish | dataset.files | Labels should be guessed from detected themes, easy to delete if wrong | [frame](frames/at-0110.jpg) |
| [02:59](#say-t-0259) | wish | dataset.files | "Download case study" should trigger capture of the PDF, feeding discovery | [frame](frames/at-0300.jpg) |
| [04:18](#say-t-0418) | insight | dataset.files | Detected themes are good | [frame](frames/at-0420.jpg) |
| [05:13](#say-t-0513) | friction | dataset.files | Raw homepage markdown is hard to use | [frame](frames/scene-0014.jpg) |
| [06:37](#say-t-0637) | wish | dataset.companies | Show "hours since last refresh" instead of a timestamp | [frame](frames/at-0635.jpg) |
| [06:52](#say-t-0652) | noise | dataset.companies | "Mark as you" and "Dismiss" on every row; use one pencil to edit | [frame](frames/at-0635.jpg) |
| [07:40](#say-t-0740) | noise | dataset.companies | Archived companies, Restore and Delete permanently always visible | [frame](frames/at-0730.jpg) |
| [08:32](#say-t-0832) | friction | dataset.sources | "A lot of things going on" (bento layout) | [frame](frames/at-0830.jpg) |
| [08:50](#say-t-0850) | lost | dataset.sources | Capture tool picker: why here, Browserless vs Firecrawl? | [frame](frames/at-0830.jpg) |
| [09:25](#say-t-0925) | expected | dataset.sources | Ignored sources sort to the top, even with filters cleared | [frame](frames/at-0930.jpg) |
| [10:07](#say-t-1007) | lost | dataset.sources | Identity mismatch: edit, hide or delete? | [frame](frames/at-1025.jpg) |
| [11:26](#say-t-1126) | friction | dataset.sources | **Bug:** Capture POST `/api/v1/competitive-intelligence/sources/{id}/scan` returned 400, no error shown | [frame](frames/at-1225.jpg) |
| [11:38](#say-t-1138) | lost | dataset.sources | No "what changed across competitors" view; only blind Capture | [frame](frames/at-1120.jpg) |
| [12:46](#say-t-1246) | insight | dataset.regulators | Regulator updates overview is "very neat" | [frame](frames/at-1225.jpg) |
| [13:05](#say-t-1305) | lost | exploration.ask.regulators | "Ask about regulators" moved me into Exploration without my noticing | [frame](frames/at-1308.jpg) |

## Notes (yours, optional)

- 

## Timeline

<a id="t-0000"></a>
### 00:00 screen

![00:00](frames/scene-0001.jpg)

<a id="say-t-0000"></a>
`00:00` Okay, before I start working with this tool, I want to have

<a id="say-t-0013"></a>
`00:13` a look around and understand

<a id="say-t-0016"></a>
`00:16` how much data we have on board. So as I open it, there are

<a id="say-t-0025"></a>
`00:25` files and this one is a search

<a id="say-t-0030"></a>
`00:30` performed on WorkEva platform and there is no preview which

<a id="say-t-0037"></a>
`00:37` is not super helpful. And

<a id="say-t-0040"></a>
`00:40` there is a markdown and this seems to be a customer story.

<a id="say-t-0051"></a>
`00:51` Yeah, it's probably a customer

<a id="say-t-0056"></a>
`00:56` story and it would be great if it was somehow guess categorized,

<a id="say-t-0108"></a>
`01:08` partnerships, positioning,

<a id="say-t-0109"></a>
`01:09` campaign. I don't know what label I should assign. I won't

<a id="say-t-0116"></a>
`01:16` assign any label. Metadata,

<a id="say-t-0122"></a>
`01:22` event or deadline. I don't think there is any event or

<a id="say-t-0125"></a>
`01:25` deadline. I will read more. But yeah,

<a id="say-t-0129"></a>
`01:29` product publication, regulatory announcements, standards,

<a id="say-t-0132"></a>
`01:32` guidelines. Let me see. Because this

<a id="say-t-0140"></a>
`01:40` one is how they adapted CSRD, ESF reporting, reporting

<a id="say-t-0151"></a>
`01:51` account policies manager. So that's

<a id="say-t-0158"></a>
`01:58` the customer job title, which is a hint for personas or ICPs

<a id="say-t-0206"></a>
`02:06` or like this. This is a signal

<a id="say-t-0209"></a>
`02:09` from product marketing perspective on what our competitor

<a id="say-t-0216"></a>
`02:16` is talking about and who they

<a id="say-t-0220"></a>
`02:20` talk to. Anyhow, this could be better. If the guesswork in

<a id="say-t-0230"></a>
`02:30` metadata was better, that would

<a id="say-t-0234"></a>
`02:34` probably be good candidates for tags and then you could

<a id="say-t-0241"></a>
`02:41` easily delete them if they were not

<a id="say-t-0244"></a>
`02:44` guessed correctly. That's the behavior I would prefer. This

<a id="say-t-0249"></a>
`02:49` one I already looked into before,

<a id="say-t-0251"></a>
`02:51` so the same note preview. And there isn't actually much

<a id="say-t-0256"></a>
`02:56` text. Okay, yeah, there is some text.

<a id="say-t-0259"></a>
`02:59` In this story, download case study. So this is a thing that

<a id="say-t-0307"></a>
`03:07` I would want to put in a workflow.

<a id="say-t-0312"></a>
`03:12` So a system recognizes that there is a case study to

<a id="say-t-0318"></a>
`03:18` download, the PDF most likely, and tells me

<a id="say-t-0325"></a>
`03:25` like, "Hey, go download it for me." And that's something we

<a id="say-t-0330"></a>
`03:30` worked on recently. It was partially

<a id="say-t-0333"></a>
`03:33` implemented. So I just want this flow to be available to

<a id="say-t-0342"></a>
`03:42` the dataset discovery where you

<a id="say-t-0349"></a>
`03:49` can find the source and then you can do a little something

<a id="say-t-0355"></a>
`03:55` about that source. It leads

<a id="say-t-0358"></a>
`03:58` you to a more detailed, richer content, more useful for

<a id="say-t-0406"></a>
`04:06` building insights. So download case

<a id="say-t-0411"></a>
`04:11` study should be a trigger for action. So that would be a

<a id="say-t-0415"></a>
`04:15` candidate for further content download.

<a id="say-t-0418"></a>
`04:18` And detected themes are actually figured out pretty good.

<a id="say-t-0427"></a>
`04:27` Label campaign, I think I assigned it

<a id="say-t-0431"></a>
`04:31` myself. So anyway, this is useful information here. Most of

<a id="say-t-0439"></a>
`04:39` everything else, like the title,

<a id="say-t-0443"></a>
`04:43` it is good, it is descriptive, good, it is not something,

<a id="say-t-0448"></a>
`04:48` something, something we had like

<a id="say-t-0450"></a>
`04:50` a entitled source, which would be the last one from files I

<a id="say-t-0456"></a>
`04:56` preview, but it's entitled source

<a id="say-t-0458"></a>
`04:58` original page, which is supposedly a homepage for Kiva. We'll

<a id="t-0500"></a>
### 05:00 screen

![05:00](frames/scene-0002.jpg)

<a id="t-0503"></a>
### 05:03 screen

![05:03](frames/scene-0005.jpg)

<a id="say-t-0508"></a>
`05:08` close it. And there is markdown,

<a id="t-0509"></a>
### 05:09 screen

![05:09](frames/scene-0014.jpg)

<a id="say-t-0513"></a>
`05:13` which really hard to get understanding of, is it a list of

<a id="say-t-0525"></a>
`05:25` their products or it's probably

<a id="say-t-0531"></a>
`05:31` like the, the every selling point. And I see some sales

<a id="say-t-0542"></a>
`05:42` quotations, it's sales text, mentioning

<a id="say-t-0551"></a>
`05:51` several personas, probably referencing leader by G2 users,

<a id="say-t-0559"></a>
`05:59` interesting. And including sustainability

<a id="say-t-0604"></a>
`06:04` management, financial close management, audit management.

<a id="say-t-0607"></a>
`06:07` So that's like categories of personas,

<a id="say-t-0610"></a>
`06:10` job titles that they find relevant for themselves. Yeah, so

<a id="say-t-0616"></a>
`06:16` there's not much to say about this.

<a id="say-t-0619"></a>
`06:19` It's probably authentic text, but it is hard to do anything

<a id="say-t-0624"></a>
`06:24` about it. Anyway, I'm looking

<a id="say-t-0629"></a>
`06:29` at all competitors, and I go to companies. This would be

<a id="say-t-0637"></a>
`06:37` handier to know like how many

<a id="say-t-0642"></a>
`06:42` days or hours since last data refresh. So I don't need to

<a id="say-t-0648"></a>
`06:48` calculate myself. Mark is you

<a id="say-t-0652"></a>
`06:52` and dismiss is a little bit unnecessary because you won't

<a id="say-t-0656"></a>
`06:56` be changing Mark as you often once

<a id="say-t-0659"></a>
`06:59` do it and you have a subtle way of showing that company is

<a id="say-t-0706"></a>
`07:06` you dismiss. I understand

<a id="say-t-0709"></a>
`07:09` that yeah, this archives the company, but it shouldn't be,

<a id="say-t-0712"></a>
`07:12` it shouldn't be that on the

<a id="say-t-0714"></a>
`07:14` surface and we can probably rearrange elements here. So we

<a id="say-t-0722"></a>
`07:22` don't need dismisses. We don't

<a id="say-t-0725"></a>
`07:25` need Mark as you. We probably need a small pencil here,

<a id="say-t-0729"></a>
`07:29` like if you want to make changes

<a id="say-t-0732"></a>
`07:32` to the item in the list. And this could probably be like

<a id="say-t-0740"></a>
`07:40` collapsed and archived companies should

<a id="say-t-0743"></a>
`07:43` not be visible. Really? So these actions also don't need to

<a id="say-t-0749"></a>
`07:49` be visible, restore and delete

<a id="say-t-0752"></a>
`07:52` permanently. Right, so I'll go for, there's nothing for me

<a id="say-t-0801"></a>
`08:01` to do here, main action at

<a id="say-t-0805"></a>
`08:05` company, short archived. I don't want to do any of that. I

<a id="say-t-0808"></a>
`08:08` see all of my competitors

<a id="say-t-0810"></a>
`08:10` I'm tracking in here. Industry governance. Yes, these are

<a id="say-t-0816"></a>
`08:16` the three governing bodies

<a id="say-t-0819"></a>
`08:19` I follow information from. There is nothing really I would

<a id="say-t-0824"></a>
`08:24` need to change. This is a part

<a id="say-t-0826"></a>
`08:26` of the data set. So I move on to sources. And there's a lot

<a id="say-t-0832"></a>
`08:32` of thing going on here.

<a id="say-t-0835"></a>
`08:35` So I'm getting used to this bento designs can frequency. So

<a id="say-t-0839"></a>
`08:39` I kind of understand that

<a id="say-t-0841"></a>
`08:41` this is one part and then this is another element in my

<a id="say-t-0847"></a>
`08:47` lunch box. Source register

<a id="say-t-0850"></a>
`08:50` capture tool. Why is it here? It is here because if I want

<a id="say-t-0858"></a>
`08:58` to capture, I would need to want

<a id="say-t-0902"></a>
`09:02` sometimes to manually select which tool I'm capturing with.

<a id="say-t-0905"></a>
`09:05` Although I'm not particularly

<a id="say-t-0907"></a>
`09:07` sure what is the difference between choosing browser less,

<a id="say-t-0911"></a>
`09:11` which I know is not working

<a id="say-t-0912"></a>
`09:12` in the platform anyway. And fire crawl. So that's, yeah,

<a id="say-t-0919"></a>
`09:19` this could be worked on. So

<a id="say-t-0925"></a>
`09:25` I see evidence ignored on the front. I kind of don't

<a id="say-t-0932"></a>
`09:32` understand why you progress first,

<a id="say-t-0936"></a>
`09:36` if it's ignored, and it's not checked. And yeah, and I don't

<a id="say-t-0943"></a>
`09:43` really filter for anything.

<a id="say-t-0948"></a>
`09:48` I'll clear filters again, just to make sure. No, it's still

<a id="say-t-0955"></a>
`09:55` on top, which is not what I

<a id="say-t-0958"></a>
`09:58` would expect. And what else? So we have configured sources.

<a id="say-t-1007"></a>
`10:07` Identity mismatch to a different

<a id="say-t-1011"></a>
`10:11` organization. Yes, of course, it belongs to different

<a id="say-t-1016"></a>
`10:16` organization. What do I do with

<a id="say-t-1018"></a>
`10:18` it? Edit. Monitoring blocked. Yes, okay. Do I need to

<a id="say-t-1029"></a>
`10:29` delete it or? Full history, hide.

<a id="say-t-1032"></a>
`10:32` Probably should hide it. Okay, it's still, yeah, why is

<a id="say-t-1048"></a>
`10:48` this one blocked? What? Vakiva.

<a id="say-t-1058"></a>
`10:58` Electing company Vakiva. Pretty sure it's the real one. Yes,

<a id="t-1101"></a>
### 11:01 screen

![11:01](frames/scene-0015.jpg)

<a id="t-1104"></a>
### 11:04 screen

![11:04](frames/scene-0017.jpg)

<a id="say-t-1107"></a>
`11:07` it is. Oh, it's not Identity

<a id="t-1108"></a>
### 11:08 screen

![11:08](frames/scene-0018.jpg)

<a id="say-t-1113"></a>
`11:13` mismatch. It is monitored. It's gone over here. Well, no,

<a id="say-t-1126"></a>
`11:26` it's not safe. And now I repeat,

<a id="say-t-1131"></a>
`11:31` if it captures anything. But I'm still not like getting the

<a id="say-t-1138"></a>
`11:38` image of what has changed

<a id="say-t-1142"></a>
`11:42` across all competitors. So I would be either blindly

<a id="say-t-1147"></a>
`11:47` hitting capture here and there, or

<a id="say-t-1153"></a>
`11:53` I don't know. So I will proceed to next person. Let's not

<a id="say-t-1204"></a>
`12:04` touch personas for the moment. Regulators,

<a id="say-t-1213"></a>
`12:13` company mention. And that's all very relevant. I'm

<a id="say-t-1223"></a>
`12:23` wondering if updates. So here we go, some

<a id="say-t-1229"></a>
`12:29` updates. November 19, that's fairly recently. What does it

<a id="say-t-1240"></a>
`12:40` say? It says something. And it

<a id="say-t-1246"></a>
`12:46` replies to, okay. Yes, that's very neat overview. Ask about

<a id="say-t-1257"></a>
`12:57` regulators. Okay, then I can ask

<a id="say-t-1305"></a>
`13:05` here. But that's, yeah. So we've fallen into a different

<a id="say-t-1314"></a>
`13:14` menu in exploration. I will terminate

<a id="say-t-1319"></a>
`13:19` my session, first session now.
