# PhoneTutor

![A 30-minute lab moves graph practice from Wednesday evening to Thursday](media/study-week.gif)

**Original idea and product concept by Junaeed Ahmed.**

I designed PhoneTutor around a question I wanted my syllabus to answer: *What should I study tonight, and will I still finish before the exam?* Give it your topics, deadlines, classes and sleep schedule. It finds room for the work and shows you when the remaining time falls short.

## From syllabus to study session

- **Plan a semester.** Paste your topics, review the estimates, and get weekly targets with daily sessions. You can also create and move tasks by hand.
- **Recover a missed evening.** Unfinished work moves into the next available study window. The original deadline stays visible.
- **Keep materials close.** Link a book, lecture or set of notes to the task where you need it.
- **Ask for help.** Use offline recall practice, or connect your own Anthropic API key for tutoring and syllabus import. Optional Google Classroom sync brings in assignments and notices. Follow [Classroom setup](CLASSROOM-SETUP.md) to register the Android package and signing certificate.

<details>
<summary><strong>Try the interactive planner on your computer</strong></summary>

Download the repository, open a terminal in its top folder and run:

```sh
python3 -m http.server 8080 --bind 127.0.0.1
```

Open **http://127.0.0.1:8080/** and choose **Try the interactive planner**. Switch between **No lab**, **30-minute lab** and **Full-hour lab** to see the real scheduler move Wednesday’s revision. Choose **Open study desk** to try your own syllabus in the browser.

</details>

## Run on a phone

| Platform | Project | Start here |
|---|---|---|
| Android | [Android Studio project](android/) | Open the android folder, sync Gradle, select a device and run the app target. |
| iPhone | [Xcode project](ios/PhoneTutor.xcodeproj/) | On a Mac, open the project, select the PhoneTutor scheme and run on an iPhone simulator. |

The planner, interface and course data model live in [web/](web/). The mobile hosts handle document access, credentials, reminders and provider requests. Offline planning works without an account. To run the scheduling and service tests, use Node.js 22 and run `node --test tests/*.test.cjs` from the repository root.

## Personal use

PhoneTutor is free to build and use for your own private study. Editing, redistribution and commercial use require written permission from Junaeed Ahmed. Your study notes and schedules are yours. [Full license](LICENSE) · [Third-party notices](THIRD-PARTY.md)
