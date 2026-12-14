package local.esportsarena.phone;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import java.util.concurrent.atomic.AtomicBoolean;

public final class SyncJob extends JobService {
    private static final int ID = 1963;
    private AtomicBoolean current;

    static void schedule(Context context) {
        JobScheduler jobs = context.getSystemService(JobScheduler.class);
        if (jobs.getPendingJob(ID) != null) return;
        jobs.schedule(new JobInfo.Builder(ID, new ComponentName(context, SyncJob.class))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setPersisted(true).setPeriodic(15 * 60 * 1000L).build());
    }

    static void cancel(Context context) {
        context.getSystemService(JobScheduler.class).cancel(ID);
    }

    @Override public boolean onStartJob(JobParameters parameters) {
        final AtomicBoolean active = new AtomicBoolean(true);
        current = active;
        new Thread(() -> {
            try { SyncStore.refresh(getApplicationContext(), null, null, null); }
            catch (Exception ignored) { /* The next periodic job can retry. */ }
            if (active.getAndSet(false)) jobFinished(parameters, false);
        }, "arena-periodic-sync").start();
        return true;
    }

    @Override public boolean onStopJob(JobParameters parameters) {
        if (current != null) current.set(false);
        return true;
    }
}
