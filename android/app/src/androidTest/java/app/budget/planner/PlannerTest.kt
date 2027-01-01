package app.budget.planner

import android.Manifest
import android.app.NotificationManager
import android.graphics.Bitmap
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.rule.GrantPermissionRule
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.FixMethodOrder
import org.junit.Rule
import org.junit.Test
import org.junit.runners.MethodSorters
import java.io.File

/** Uses the real app against a local copy of the server, filled by web/test/e2e.mjs. */
@FixMethodOrder(MethodSorters.NAME_ASCENDING)
class PlannerTest {
    @get:Rule(order = 0) val allow: GrantPermissionRule = GrantPermissionRule.grant(Manifest.permission.POST_NOTIFICATIONS)
    @get:Rule(order = 1) val app = createAndroidComposeRule<MainActivity>()
    private val tools = InstrumentationRegistry.getInstrumentation()

    private fun waitFor(matcher: SemanticsMatcher) = app.waitUntil(30_000) { app.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty() }
    private fun big(text: String) = waitFor(hasTestTag("big") and hasText(text, substring = true))
    /** Pop-ups cover what is behind them, so wait for one to leave before tapping there. */
    private fun gone(text: String) = app.waitUntil(30_000) { app.onAllNodes(hasText(text, substring = true)).fetchSemanticsNodes().isEmpty() }
    private fun picture(name: String) {
        app.waitForIdle()
        val dir = InstrumentationRegistry.getArguments().getString("additionalTestOutputDir") ?: return
        File(dir, "$name.png").outputStream().use { tools.uiAutomation.takeScreenshot().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun test1TrackAMonth() {
        app.onAllNodesWithTag("site").assertCountEquals(0)
        app.onNodeWithTag("name").performTextInput("tester")
        // The third wrong password makes them wait 30 seconds.
        app.onNodeWithTag("password").performTextInput("wrong")
        app.onNodeWithText("Log in").performScrollTo().performClick()
        repeat(2) {
            app.waitUntil(60_000) { app.onAllNodesWithText("Log in").fetchSemanticsNodes().isNotEmpty() && app.onAllNodes(hasText("is not right", substring = true)).fetchSemanticsNodes().isNotEmpty() }
            app.onNodeWithText("Log in").performScrollTo().performClick()
        }
        app.waitUntil(60_000) { app.onAllNodes(hasText("Try again in ", substring = true)).fetchSemanticsNodes().isNotEmpty() }
        app.onNodeWithText("Try again in ", substring = true).assertIsNotEnabled()
        picture("locked")
        app.waitUntil(60_000) { app.onAllNodesWithText("You can try to log in again now.").fetchSemanticsNodes().isNotEmpty() }
        app.onNodeWithTag("password").performTextReplacement("local-test-only-1")
        app.onNodeWithText("Log in").performScrollTo()
        picture("login")
        app.onNodeWithText("Log in").performClick()
        app.waitUntil(90_000) { app.onAllNodes(hasTestTag("big") and hasText("800.00", substring = true)).fetchSemanticsNodes().isNotEmpty() }
        app.onNodeWithTag("per-day", true).assertExists()
        picture("home")

        val context = tools.targetContext
        WorkManager.getInstance(context).enqueue(OneTimeWorkRequestBuilder<ReminderWorker>().build())
        val shade = context.getSystemService(NotificationManager::class.java)
        app.waitUntil(30_000) { shade.activeNotifications.size >= 2 }
        val titles = shade.activeNotifications.map { it.notification.extras.getString("android.title") }
        assertTrue("$titles", titles.contains("Water is due today") && titles.contains("It\u2019s salary day"))

        app.onNodeWithText("Received").performClick()
        waitFor(hasText("Free to spend: ", substring = true))
        picture("received")
        big("1,100.00")
        gone("received. Free to spend")
        app.onNode(hasScrollToNodeAction()).performScrollToNode(hasTestTag("amount"))
        app.onNodeWithTag("amount").performTextInput("50")
        app.onNodeWithText("Add").performClick()
        waitFor(hasText("spent on Food", substring = true))
        picture("spent")
        gone("spent on Food")
        app.onNode(hasScrollToNodeAction()).performScrollToNode(hasContentDescription("Mark Water as paid"))
        picture("home-lower")
        // Stop the clock halfway to see the stamp.
        app.mainClock.autoAdvance = false
        app.onNodeWithContentDescription("Mark Water as paid").performClick()
        app.mainClock.advanceTimeBy(700)
        app.onNodeWithTag("stamp", true).assertExists()
        Thread.sleep(500)
        picture("stamp")
        app.mainClock.autoAdvance = true
        app.waitUntil(30_000) { app.onAllNodesWithTag("stamp", true).fetchSemanticsNodes().isEmpty() }
        app.onNode(hasScrollToNodeAction()).performScrollToIndex(0)
        big("1,050.00")

        for (tab in listOf("Bills", "Money", "Savings", "Settings")) {
            app.onNode(hasText(tab) and hasClickAction() and isSelectable()).performClick()
            app.waitForIdle()
            picture(tab.lowercase())
        }
        app.onNodeWithContentDescription("Next month").assertIsNotEnabled()
        app.onNodeWithContentDescription("Previous month").performClick()
        waitFor(hasText("Now showing", substring = true))
        picture("month-changed")
        // Earlier months can only be looked at, until someone asks to edit one.
        openTab("Home")
        waitFor(hasText("viewing", substring = true))
        app.onAllNodesWithTag("amount").assertCountEquals(0)
        app.onAllNodesWithText("Add bill").assertCountEquals(0)
        picture("past-view")
        app.onNode(hasText("Edit ", substring = true) and hasClickAction()).performClick()
        waitFor(hasText("editing", substring = true) and !hasClickAction())
        app.onNode(hasScrollToNodeAction()).performScrollToNode(hasTestTag("amount"))
        picture("past-edit")
        app.onNodeWithText("Done editing").performClick()
        gone("Done editing")
        app.onNodeWithContentDescription("Next month").performClick()
        gone("viewing")
        waitFor(hasText("Back to this month", substring = true))
        app.onNodeWithText(monthName(monthOf(today()))).performClick()
        waitFor(hasText("This month"))
        picture("months")
        app.onNodeWithText("This month").performClick()
        openTab("Settings")
        app.onNodeWithText("Every", substring = true).performClick()
        waitFor(hasText("Edit salary days"))
        picture("salary-days")
        app.waitUntil(30_000) { Store.state.value.pending.isEmpty() }
    }

    /** Runs second: a phone paid over 8 months, then clearing everything and restoring it. */
    @Test fun test2TrackAPlanThenClear() {
        big("1,050.00")
        app.onNode(hasScrollToNodeAction()).performScrollToNode(hasContentDescription("New category"))
        app.onNodeWithContentDescription("New category").performClick()
        app.onNode(hasText("Name") and hasSetTextAction()).performTextInput("Pets")
        app.onNodeWithContentDescription("Pets").performScrollTo().performClick()
        picture("icons")
        app.onNode(hasText("Add") and hasClickAction() and hasAnyAncestor(isDialog())).performScrollTo().performClick()
        waitFor(hasText("Pets added to your categories", substring = true))
        gone("added to your categories")
        // Hold the new one and drag it to the first place.
        app.onNode(hasScrollToNodeAction()).performScrollToNode(hasText("Arrange"))
        app.onNodeWithText("Arrange").performClick()
        val first = app.onNodeWithTag("arrange-Food").fetchSemanticsNode().positionInRoot
        val path = first - app.onNodeWithTag("arrange-Pets").fetchSemanticsNode().positionInRoot
        app.onNodeWithTag("arrange-Pets").performTouchInput { down(center); advanceEventTime(1_000); repeat(10) { moveBy(path / 10f) }; up() }
        picture("arrange")
        app.onNodeWithText("Save").performScrollTo().performClick()
        waitFor(hasText("in their new order", substring = true))
        gone("in their new order")
        val order = categories(Store.state.value.records.values.toList())
        assertTrue("$order", order.take(2) == listOf("Pets", "Food"))
        app.onNode(hasScrollToNodeAction()).performScrollToNode(hasTestTag("amount"))
        app.onNodeWithTag("amount").performTextInput("5")
        app.onNodeWithText("Add").performClick()
        app.waitUntil(30_000) { Store.state.value.records.values.any { it.type == "expense" && it.cents == 500L } }
        val spentOn = Store.state.value.records.values.first { it.type == "expense" && it.cents == 500L }.str("category")
        assertTrue("Logged under $spentOn", spentOn == "Pets")
        waitFor(hasText("spent on Pets", substring = true))
        picture("category")
        gone("spent on Pets")

        openTab("Bills")
        app.onNodeWithText("Add bill").performClick()
        app.onNode(hasText("Name") and hasSetTextAction()).performTextInput("Phone")
        app.onNode(hasText("Amount") and hasSetTextAction()).performTextInput("10")
        app.onNodeWithText("For a number of months").performScrollTo().performClick()
        app.onNodeWithText("Save").performScrollTo().performClick()
        waitFor(hasText("Enter how many months", substring = true))
        app.onNode(hasText("Months to pay") and hasSetTextAction()).performScrollTo().performTextInput("8")
        picture("plan-form")
        app.onNodeWithText("Save").performScrollTo().performClick()
        waitFor(hasText("for 8 months", substring = true))
        gone("for 8 months")
        app.onAllNodesWithContentDescription("Mark Phone as paid").onFirst().performClick()
        waitFor(hasText("7 months left. Keep it up!", substring = true))
        gone("Keep it up!")
        waitFor(hasText("1 of 8 paid", substring = true))
        // Everything is paid now, so only the filter for paid bills shows them.
        app.onNode(hasScrollToNodeAction()).performScrollToNode(hasTestTag("bills-amount"))
        app.onNodeWithTag("bills-amount").performClick()
        app.onNodeWithTag("bills-unpaid").performClick()
        waitFor(hasText("Nothing left to pay this month."))
        picture("bills-filter")
        app.onNodeWithTag("bills-all").performClick()
        gone("Nothing left to pay this month.")
        picture("plan")
        openTab("Home")
        picture("cheer")
        app.onNode(hasScrollToNodeAction()).performScrollToNode(hasText("Coming up later"))
        picture("later")
        app.onNodeWithText("Coming up later").performClick()
        waitFor(hasText("Back to Home"))
        picture("back")
        app.onNodeWithText("Back to Home").performClick()
        waitFor(hasText("Coming up later")) // Still scrolled to where it was.
        app.onNodeWithText("Coming up later").assertIsDisplayed()
        app.waitUntil(30_000) { Store.state.value.pending.isEmpty() }
        val saved = Store.state.value.records.values.toList()

        openTab("Settings")
        picture("settings-short")
        app.onNode(hasScrollToNodeAction()).performScrollToNode(hasText("Show all", substring = true))
        app.onNodeWithText("Show all", substring = true).performClick()
        app.onNode(hasScrollToNodeAction()).performScrollToNode(hasText("Show less"))
        app.onNodeWithText("Show less").performClick()
        app.onNode(hasScrollToNodeAction()).performScrollToNode(hasText("Your data"))
        app.onNodeWithText("Your data").performClick()
        waitFor(hasText("Clear data") and hasClickAction())
        app.onNode(hasText("Clear data") and hasClickAction()).performScrollTo()
        picture("settings-lower")
        app.onNode(hasText("Clear data") and hasClickAction()).performClick()
        app.onNodeWithTag("sure").performScrollTo().performTextInput("DELETE")
        app.onNodeWithText("Delete").assertIsNotEnabled()
        app.onNodeWithText("Everything").performScrollTo().performClick()
        picture("clear")
        app.onNodeWithText("Delete").assertIsEnabled().performClick()
        waitFor(hasText("All data cleared", substring = true))
        val left = Store.state.value.records.values
        assertTrue("$left", left.filter { it.type != "settings" }.all { it.deleted && it.data.isEmpty() } && Money(left.toList()).code == "PHP")
        Store.restore(saved)
        app.waitUntil(30_000) { Store.state.value.pending.isEmpty() }
    }

    /** Scrolling past the end of a form must not move the form. */
    @Test fun test3FormStaysStill() {
        waitFor(hasTestTag("big"))
        openTab("Bills")
        app.onNodeWithText("Add bill").performClick()
        app.onNodeWithText("For a number of months").performScrollTo().performClick()
        app.onNode(hasText("Months to pay") and hasSetTextAction()).performScrollTo().performClick()
        app.waitForIdle()
        val save = app.onNodeWithText("Save")
        val form = app.onNode(hasScrollAction() and hasAnyDescendant(hasText("Save")))
        repeat(3) { form.performTouchInput { swipeUp(durationMillis = 80) }; app.waitForIdle() }
        val seen = mutableListOf<Int>()
        app.mainClock.autoAdvance = false
        repeat(4) {
            form.performTouchInput { swipeUp(durationMillis = 60) }
            repeat(25) { app.mainClock.advanceTimeByFrame(); seen += save.fetchSemanticsNode().positionOnScreen.y.toInt() }
        }
        app.mainClock.autoAdvance = true
        picture("form-scrolled")
        println("Save button heights: ${seen.distinct()}")
        assertTrue("Save moved: ${seen.distinct()}", seen.max() - seen.min() <= 2)
    }
    /** Saving every day: set it up, be reminded, save it. Then dark mode. */
    @Test fun test4SaveEveryDay() {
        waitFor(hasTestTag("big"))
        openTab("Savings")
        app.onNodeWithText("Edit plan").performClick()
        app.onNodeWithText("Every week").performScrollTo().performClick()
        picture("saving-plan")
        app.onNodeWithText("Every day").performScrollTo().performClick()
        app.onNode(hasText("Save each time") and hasSetTextAction()).performScrollTo().performTextReplacement("20")
        app.onNodeWithText("Save").performScrollTo().performClick()
        waitFor(hasText("20.00 every day.", substring = true))
        gone("Savings plan updated")
        // Dates are optional: add one, then take it away.
        app.onNodeWithText("Edit plan").performClick()
        app.onNodeWithText("Start date (optional)").performScrollTo().performClick()
        app.onNodeWithText("Choose").performClick()
        app.onNodeWithText("Remove start date").performScrollTo()
        picture("saving-dates")
        app.onNodeWithText("Save").performScrollTo().performClick()
        waitFor(hasText("20.00 every day from ", substring = true))
        gone("Savings plan updated")
        app.onNodeWithText("Edit plan").performClick()
        app.onNodeWithText("Remove start date").performScrollTo().performClick()
        app.onNodeWithText("Save").performScrollTo().performClick()
        waitFor(hasText("20.00 every day.", substring = true))
        gone("Savings plan updated")
        WorkManager.getInstance(tools.targetContext).enqueue(OneTimeWorkRequestBuilder<ReminderWorker>().build())
        val shade = tools.targetContext.getSystemService(NotificationManager::class.java)
        app.waitUntil(30_000) { shade.activeNotifications.any { it.notification.extras.getString("android.title") == "Time to save" } }
        openTab("Home")
        waitFor(hasText("Time to save"))
        picture("time-to-save")
        app.onNodeWithText("I saved it").performClick()
        waitFor(hasText("saved. Keep it up!", substring = true))
        app.onAllNodesWithText("Time to save").assertCountEquals(0)
        gone("saved. Keep it up!")
        app.onNode(hasScrollToNodeAction()).performScrollToNode(hasText("Your recap"))
        app.onNodeWithText("Your recap").performClick()
        waitFor(hasText("You saved"))
        waitFor(hasText("You kept", substring = true))
        Thread.sleep(1_500)
        picture("recap")
        // Hide the savings, see that they're gone, and bring them back.
        app.onNodeWithText("Choose what to show").performScrollTo().performClick()
        app.onAllNodes(isToggleable())[0].performScrollTo().performClick()
        picture("recap-choose")
        app.onNodeWithText("Show my recap").performScrollTo().performClick()
        gone("You saved")
        app.onAllNodesWithText("Saved each month").assertCountEquals(0)
        picture("recap-hidden")
        app.onNodeWithText("Choose what to show").performScrollTo().performClick()
        app.onAllNodes(isToggleable())[0].performScrollTo().performClick()
        app.onNodeWithText("Show my recap").performScrollTo().performClick()
        waitFor(hasText("You saved"))
        app.onNodeWithTag("recap-12").performScrollTo().performClick()
        waitFor(hasText("Your last year"))
        app.onNodeWithText("Done").performScrollTo()
        picture("recap-year")
        app.onNodeWithText("Share").performScrollTo().performClick()
        waitFor(hasText("Share my recap"))
        picture("recap-share")
        app.onNode(isToggleable()).performScrollTo().performClick()
        app.onNode(isToggleable()).assertIsOn()
        picture("recap-share-amounts")
        for (design in Design.entries) {
            app.onNodeWithText(design.label).performScrollTo().performClick()
            waitFor(hasText("Save picture"))
            picture("recap-share-${design.label.lowercase()}")
        }
        // Each design makes a real video of about 6 seconds that other apps can read, ending on its own color.
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val colors = mapOf(Design.CLASSIC to 0x10382B, Design.RING to 0x042C53, Design.COINS to 0x085041, Design.RECEIPT to 0x14654A)
        app.onNodeWithText("Video").performScrollTo().performClick()
        for ((design, color) in colors) {
            app.onNodeWithText(design.label).performScrollTo().performClick()
            waitFor(hasText("Making your video\u2026"))
            if (design == Design.RECEIPT) { Thread.sleep(2_000); picture("recap-video-making") }
            app.waitUntil(90_000) { app.onAllNodesWithText("Save video").fetchSemanticsNodes().isNotEmpty() }
            val film = shareFile(context, "budget-recap.mp4")
            InstrumentationRegistry.getArguments().getString("additionalTestOutputDir")?.let { film.copyTo(File(it, "recap-${design.label.lowercase()}.mp4"), true) }
            android.media.MediaMetadataRetriever().apply { setDataSource(context, shareUri(context, film)) }.use { video ->
                val long = video.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_DURATION)!!.toLong()
                assertTrue("$design $long ms", long in 5_500..7_500)
                val last = video.getFrameAtTime(long * 1000, android.media.MediaMetadataRetriever.OPTION_CLOSEST)!!
                val corner = last.getPixel(last.width / 2, last.height - 12)
                for (shift in listOf(16, 8, 0)) assertEquals("$design color", (color shr shift and 255).toFloat(), (corner shr shift and 255).toFloat(), 20f)
            }
        }
        picture("recap-video")
        app.onNodeWithText("Back to my recap").performScrollTo().performClick()
        app.onNodeWithText("Done").performScrollTo().performClick()
        gone("Your last year")
        openTab("Settings")
        app.onNode(hasScrollToNodeAction()).performScrollToNode(hasText("Dark"))
        app.onNodeWithText("Dark").performClick()
        waitFor(hasText("Dark mode is on."))
        picture("dark-settings")
        openTab("Bills")
        picture("dark-bills")
        openTab("Home")
        app.onNode(hasScrollToNodeAction()).performScrollToIndex(0)
        picture("dark-home")
        app.waitUntil(30_000) { Store.state.value.pending.isEmpty() }
    }
    private fun openTab(name: String) { app.onNode(hasText(name) and hasClickAction() and isSelectable()).performClick(); app.waitForIdle() }
}
