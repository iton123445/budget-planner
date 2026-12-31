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
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import java.io.File

/** Uses the real app against a local copy of the server, filled by web/test/e2e.mjs. */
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

    @Test fun trackAMonth() {
        app.onNodeWithTag("site").performTextReplacement("http://10.0.2.2:8787")
        app.onNodeWithTag("name").performTextInput("tester")
        app.onNodeWithTag("password").performTextInput("local-test-only-1")
        app.onNodeWithText("Log in").performScrollTo()
        picture("login")
        app.onNodeWithText("Log in").performClick()
        app.waitUntil(90_000) { app.onAllNodes(hasTestTag("big") and hasText("800.00", substring = true)).fetchSemanticsNodes().isNotEmpty() }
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
        app.onNodeWithContentDescription("Mark Water as paid").performClick()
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
        app.onNodeWithContentDescription("Next month").performClick()
        waitFor(hasText("Back to this month", substring = true))
        app.onNodeWithText(monthName(monthOf(today()))).performClick()
        waitFor(hasText("This month"))
        picture("months")
        app.onNodeWithText("This month").performClick()
        app.onNodeWithText("Every", substring = true).performClick()
        waitFor(hasText("Edit salary days"))
        picture("salary-days")
        app.waitUntil(30_000) { Store.state.value.pending.isEmpty() }
    }
}
