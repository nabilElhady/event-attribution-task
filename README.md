# Event Attribution Task

A Node.js/TypeScript solution for attributing LinkedIn messages to their most recent comments within a 48-hour window.

## Overview

This project processes a stream of LinkedIn events (comments and messages) and determines whether each message can be attributed to a recent comment from the same profile. This is useful for understanding engagement patterns and lead quality in social selling scenarios.

---

## Installation & Usage

### Prerequisites
- Node.js 16+ 
- npm or yarn

### Setup
```bash
npm install
```

### Run
```bash
npm start
```

This will:
1. Read events from `src/data/events.json`
2. Process attribution logic
3. Output results to `output/attributed.json`

---

## Current Implementation: 48-Hour Attribution Logic

### Core Algorithm

For each **message** event, the system:

1. **Filters by Profile**: Finds all comments from the same `profile_id`
2. **Time Boundary Check**: Filters comments that occurred:
   - **Before** the message timestamp (causal relationship)
   - **Within 48 hours** of the message (recent engagement window)
3. **Selects Most Recent**: Chooses the closest comment to the message time
4. **Attribution Decision**: 
   - ✅ **Attributed** if a qualifying comment exists
   - ❌ **Unattributed** if no comments meet the criteria

### Why 48 Hours?

The 48-hour window represents a reasonable engagement timeframe where:
- The comment is fresh in the user's mind
- The message is likely a follow-up to the comment interaction
- Older comments have declining correlation with message intent

### Edge Cases Handled

- **No comments from profile**: Marked as unattributed
- **Multiple qualifying comments**: Selects the most recent one
- **Comments after message**: Ignored (no causal relationship)
- **Comments older than 48h**: Marked as unattributed with reason

---

## Future Integration: Unipile Polling Architecture

When scaling to production with live Unipile API polling:

### 1. Scheduled Polling Job

```typescript
// Pseudo-architecture
CronJob (every 5 minutes)
  └─> Poll Unipile API for new events
  └─> Handle pagination with cursor
  └─> Store events in database
  └─> Trigger attribution processing
```

**Implementation approach:**
- Use **AWS Lambda + EventBridge** for serverless scheduling
- Or **BullMQ** with a `RepeatableJob` for queue-based cron
- Store last successful `cursor` position in **Redis or DynamoDB**

### 2. Cursor Management for Pagination

```typescript
interface PollingState {
  lastCursor: string;
  lastPollTime: Date;
  consecutiveFailures: number;
}

async function pollUnipile(state: PollingState) {
  const response = await unipileAPI.getEvents({
    cursor: state.lastCursor,
    limit: 100
  });
  
  // Process events batch
  await processEventsBatch(response.events);
  
  // Update cursor for next poll
  await saveCursor(response.nextCursor);
  
  return response.nextCursor;
}
```

**Key considerations:**
- **Cursor persistence**: Store in Redis/DynamoDB for crash recovery
- **Idempotency**: Use event IDs to prevent duplicate processing
- **Backoff on failures**: Exponential retry with max attempts

### 3. Rate Limit Handling

Unipile likely has rate limits (e.g., 100 requests/minute). Strategy:

```typescript
class RateLimiter {
  private queue: Queue;
  
  async throttledRequest(endpoint: string) {
    // Wait if we're at rate limit
    await this.queue.add('unipile-request', { endpoint }, {
      limiter: {
        max: 100,      // Max requests
        duration: 60000 // Per minute
      }
    });
  }
}
```

**Approach:**
- Use **BullMQ rate limiting** to enforce API limits
- Implement **429 retry logic** with exponential backoff
- Monitor rate limit headers and adjust polling frequency

### 4. Database Schema for Events

```typescript
// Firestore/MongoDB structure
interface StoredEvent {
  id: string;              // Unipile event ID (for deduplication)
  type: 'comment' | 'message';
  profile_id: string;
  text: string;
  timestamp: Date;
  processed: boolean;      // Attribution completed?
  attributed_to?: string;  // ID of comment if attributed
  created_at: Date;
  indexed_at: Date;
}

// Indexes needed:
// - profile_id + timestamp (for attribution queries)
// - processed (for batch processing)
// - id (for deduplication)
```

---

## Future Integration: Async AI Classification

The attribution result feeds into an AI classification pipeline to categorize message intent (e.g., "interested lead," "recruiter," "spam").

### 1. Queue-Based Architecture

```
Message Attributed
  └─> Enqueue to `ai-classification` queue
      └─> Worker picks up job
          └─> Call OpenAI API with context
          └─> Store classification result
          └─> Update UI/notification
```

**Why async?**
- OpenAI API can take 2-5 seconds per request
- Prevents blocking the main event ingestion pipeline
- Allows retry on API failures without losing data

### 2. Implementation with BullMQ + Redis

```typescript
// Job Producer
async function enqueueAIClassification(attributedMessage: AttributedMessage) {
  await classificationQueue.add('classify', {
    message_id: attributedMessage.message.id,
    message_text: attributedMessage.message.text,
    comment_context: attributedMessage.attributed_to_comment?.text,
    profile_id: attributedMessage.message.profile_id
  }, {
    attempts: 3,              // Retry up to 3 times
    backoff: {
      type: 'exponential',
      delay: 2000             // 2s, 4s, 8s
    },
    removeOnComplete: true    // Clean up after success
  });
}

// Job Worker
classificationQueue.process('classify', async (job) => {
  const { message_text, comment_context } = job.data;
  
  const prompt = `
    Context: User commented "${comment_context}" then messaged "${message_text}".
    Classify intent: interested_lead, recruiter, spam, other.
  `;
  
  const result = await openai.chat.completions.create({
    model: 'gpt-4',
    messages: [{ role: 'user', content: prompt }]
  });
  
  // Store classification
  await database.updateMessage(job.data.message_id, {
    ai_classification: result.choices[0].message.content,
    classified_at: new Date()
  });
});
```

### 3. Error Handling & Dead Letter Queue

```typescript
// Failed jobs go to DLQ after max retries
classificationQueue.on('failed', async (job, error) => {
  if (job.attemptsMade >= job.opts.attempts) {
    await deadLetterQueue.add('dlq-classification', {
      original_job: job.data,
      error: error.message,
      failed_at: new Date()
    });
    
    // Alert monitoring system
    await alerting.send({
      message: `AI classification failed for message ${job.data.message_id}`,
      severity: 'warning'
    });
  }
});
```

### 4. Deduplication Strategy

Prevent processing the same message multiple times:

```typescript
await classificationQueue.add('classify', jobData, {
  jobId: `classify-${message.id}`, // Unique job ID
  removeOnComplete: true
});
```

BullMQ automatically deduplicates based on `jobId`.

### 5. Scaling Considerations

**For high volume (10K+ messages/day):**

- **Multiple workers**: Run 5-10 worker processes to parallelize AI calls
- **Priority queues**: Fast-track VIP profiles or high-value leads
- **Batch processing**: Group messages by profile for context-aware classification
- **Cost optimization**: Cache similar classifications to reduce API calls

---

## Architecture Summary

```
Unipile API (LinkedIn Events)
    ↓
[Polling Service] → Stores events in DB
    ↓
[Attribution Service] → Matches messages to comments
    ↓
[BullMQ Queue] → ai-classification jobs
    ↓
[Worker Pool] → OpenAI API calls
    ↓
[Database] → Updated with classifications
    ↓
[Frontend/API] → Display results to users
```

---

## Project Structure

```
/root
├── src/
│   ├── data/
│   │   └── events.json          # Input sample data
│   ├── utils/
│   │   └── attribution.ts       # Core attribution logic
│   └── main.ts                  # Main execution script
├── output/
│   └── attributed.json          # Results output
├── README.md                    # This file
├── package.json
└── tsconfig.json
```

---

## Sample Output

```json
[
  {
    "message": {
      "type": "message",
      "profile_id": "A123",
      "text": "Can we discuss your service?",
      "timestamp": "2025-10-13T08:00:00Z"
    },
    "attributed": true,
    "attributed_to_comment": {
      "type": "comment",
      "profile_id": "A123",
      "text": "Totally agree with your point.",
      "timestamp": "2025-10-13T06:00:00Z"
    },
    "time_difference_hours": 2
  },
  {
    "message": {
      "type": "message",
      "profile_id": "B555",
      "text": "Thanks for connecting!",
      "timestamp": "2025-10-13T10:00:00Z"
    },
    "attributed": false,
    "reason": "No comments found from this profile"
  }
]
```

---

## Technical Decisions

### Why TypeScript?
- Strong typing prevents runtime errors in production
- Better IDE support for large codebases
- Easier refactoring as the project grows

### Why Separate Attribution Logic?
- **Modularity**: Easy to test independently
- **Reusability**: Can be imported in polling service, API endpoints, etc.
- **Clarity**: Clean separation of concerns

### Why Detailed Output?
- `time_difference_hours`: Useful for tuning the 48-hour threshold
- `reason` field: Helps debug why messages aren't attributed
- Full event objects: Easy to audit results without looking up original data

---

## Next Steps for Production

1. **Add unit tests** (Jest/Mocha) for attribution logic
2. **Implement Unipile API client** with proper error handling
3. **Set up BullMQ + Redis** for job queue
4. **Create database models** (Firestore/Postgres)
5. **Build monitoring/alerting** for failed jobs and API errors
6. **Deploy** to AWS Lambda or containerized service

---

## Author

**Nabil Elhady**  
Backend Engineer | Node.js, AWS, Queue Systems  
Egypt, UTC+3

---

## License

ISC