package app.budget.planner

import android.Manifest
import android.app.*
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.work.*
import java.time.Duration
import java.time.LocalDateTime
import java.time.ZoneId
import java.util.concurrent.TimeUnit

private const val CHANNEL = "reminders"

private fun nextNine(): LocalDateTime = LocalDateTime.now().let { now -> now.toLocalDate().atTime(9, 0).let { if (it.isAfter(now)) it else it.plusDays(1) } }

class App : Application() {
    override fun onCreate() {
        super.onCreate()
        Store.init(this)
        getSystemService(NotificationManager::class.java)
            .createNotificationChannel(NotificationChannel(CHANNEL, "Bills, salary and saving days", NotificationManager.IMPORTANCE_DEFAULT))
        val daily = PeriodicWorkRequestBuilder<ReminderWorker>(1, TimeUnit.DAYS).setInitialDelay(Duration.between(LocalDateTime.now(), nextNine())).build()
        WorkManager.getInstance(this).enqueueUniquePeriodicWork("reminders", ExistingPeriodicWorkPolicy.KEEP, daily)
    }
}

class ReminderWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        // A failed sync is fine: reminders also work from what the phone already knows.
        Store.sync()
        if (Store.state.value.token != null) notify(applicationContext, Store.state.value.records.values.toList(), today())
        // Aim for 9 again; otherwise each late run would push all later ones back.
        WorkManager.getInstance(applicationContext).enqueueUniquePeriodicWork("reminders", ExistingPeriodicWorkPolicy.UPDATE,
            PeriodicWorkRequestBuilder<ReminderWorker>(1, TimeUnit.DAYS)
                .setNextScheduleTimeOverride(nextNine().atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()).build())
        return Result.success()
    }

    private fun notify(context: Context, records: List<Record>, now: String) {
        if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val money = Money(records)
        for ((due, days) in reminders(records, now)) {
            val last = due.of > 0 && due.part == due.of
            val whenText = when {
                days < 0 -> "is overdue by ${plural(-days, "day")}"
                days == 0 -> "is due today"
                days == 1 -> "is due tomorrow"
                else -> "is due in $days days"
            }
            show(context, "${due.billId}:${due.month}", (if (last) "Last payment: " else "") + "${due.name} $whenText",
                "${money(due.cents)}. " + (if (last) "One more and you\u2019re done!" else if (due.of > 0) "Payment ${due.part} of ${due.of}." else "") .let { if (it.isEmpty()) it else "$it " } + "Tap to mark it as paid.")
        }
        for (r in paydayReminders(records, now)) {
            show(context, r.id, if (r.date == now) "It\u2019s salary day" else "Did your salary arrive?", "${r.str("name")}: ${money(r.cents)}. Tap when you\u2019ve received it.")
        }
        val ready = recapReady(records, now)
        if (now.endsWith("-01") && ready != null && ready.count > 0) show(context, "recap:${ready.end}", "Your ${spanName(ready.count)} recap is ready", "See what you received, paid and saved.")
        val due = savingDue(records, now)
        if (due != null && savingSchedule(records)!!.flag("notify") && daysBetween(due.date, now) <= 2) show(context, "save:${due.date}", "Time to save", "${money(due.cents)}. Tap when you\u2019ve saved it.")
    }

    private fun show(context: Context, tag: String, title: String, text: String) {
        val open = PendingIntent.getActivity(context, 0, Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP), PendingIntent.FLAG_IMMUTABLE)
        context.getSystemService(NotificationManager::class.java).notify(tag, 1,
            Notification.Builder(context, CHANNEL).setSmallIcon(R.drawable.ic_notification).setColor(context.getColor(R.color.brand))
                .setContentTitle(title).setContentText(text).setContentIntent(open).setAutoCancel(true).build())
    }
}
