package com.phonetutor.planner;

import android.Manifest;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public final class StudyReminders extends BroadcastReceiver {
    private static final String CHANNEL = "study_blocks";
    private static final String ALARM = "com.phonetutor.planner.STUDY_BLOCK";

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("reminders", Context.MODE_PRIVATE);
    }

    static boolean allowed(Context context) {
        if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return false;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Study blocks", NotificationManager.IMPORTANCE_DEFAULT);
        manager.createNotificationChannel(channel);
        return manager.areNotificationsEnabled() && manager.getNotificationChannel(CHANNEL).getImportance() != NotificationManager.IMPORTANCE_NONE;
    }

    static void replace(Context context, JSONArray items) throws JSONException {
        if (items.length() > 4096) throw new IllegalArgumentException("Too many reminders requested.");
        JSONArray future = new JSONArray();
        long now = System.currentTimeMillis();
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.getJSONObject(i);
            if (item.getLong("at") > now) {
                future.put(new JSONObject().put("id", item.getString("id")).put("title", item.getString("title")).put("at", item.getLong("at")));
            }
        }
        schedule(context, future);
    }

    private static void schedule(Context context, JSONArray items) throws JSONException {
        prefs(context).edit().putString("pending", items.toString()).apply();
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        PendingIntent wake = PendingIntent.getBroadcast(context, 1,
            new Intent(context, StudyReminders.class).setAction(ALARM),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        alarms.cancel(wake);
        if (items.length() == 0) return;
        long next = Long.MAX_VALUE;
        for (int i = 0; i < items.length(); i++) next = Math.min(next, items.getJSONObject(i).getLong("at"));
        // A single inexact alarm avoids polling or requiring restricted exact-alarm access.
        alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, wake);
    }

    @Override public void onReceive(Context context, Intent intent) {
        try {
            JSONArray pending = new JSONArray(prefs(context).getString("pending", "[]"));
            JSONArray future = new JSONArray();
            long now = System.currentTimeMillis();
            boolean notify = ALARM.equals(intent.getAction()) && allowed(context);
            for (int i = 0; i < pending.length(); i++) {
                JSONObject item = pending.getJSONObject(i);
                long time = item.getLong("at");
                if (time > now) future.put(item);
                else if (notify && now - time < 6 * 3600_000L) show(context, item);
            }
            schedule(context, future);
        } catch (JSONException ignored) { prefs(context).edit().remove("pending").apply(); }
    }

    private static void show(Context context, JSONObject item) throws JSONException {
        PendingIntent open = PendingIntent.getActivity(context, 0, new Intent(context, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification n = new Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.notification_book).setContentTitle("Time to study")
            .setContentText(item.getString("title")).setVisibility(Notification.VISIBILITY_PRIVATE)
            .setContentIntent(open).setAutoCancel(true).build();
        context.getSystemService(NotificationManager.class).notify(item.getString("id"), 1, n);
    }
}
