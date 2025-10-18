export interface Event {
  type: 'comment' | 'message';
  profile_id: string;
  text: string;
  timestamp: string;
}

export interface AttributedMessage {
  message: Event;
  attributed: boolean;
  attributed_to_comment?: Event;
  time_difference_hours?: number;
  reason?: string;
}

/**
 * Attributes messages to their most recent comments within 48 hours
 * 
 * Logic:
 * - For each message, find all comments from the same profile_id
 * - Filter comments that occurred BEFORE the message
 * - Filter comments within 48 hours of the message timestamp
 * - Select the MOST RECENT comment (closest to message time)
 * 
 * @param events - Array of comment and message events
 * @returns Array of attributed messages with their matching comments
 */
export function attributeMessagesToComments(events: Event[]): AttributedMessage[] {
  const FORTY_EIGHT_HOURS_MS = 48 * 60 * 60 * 1000;
  
  // Separate messages and comments for efficient processing
  const messages = events.filter(e => e.type === 'message');
  const comments = events.filter(e => e.type === 'comment');
  
  return messages.map(message => {
    const messageTime = new Date(message.timestamp).getTime();
    
    // Find all comments from the same profile
    const profileComments = comments.filter(
      comment => comment.profile_id === message.profile_id
    );
    
    // No comments from this profile at all
    if (profileComments.length === 0) {
      return {
        message,
        attributed: false,
        reason: 'No comments found from this profile'
      };
    }
    
    // Filter comments that are:
    // 1. Before the message timestamp
    // 2. Within 48 hours of the message
    const eligibleComments = profileComments
      .map(comment => ({
        comment,
        commentTime: new Date(comment.timestamp).getTime()
      }))
      .filter(({ commentTime }) => {
        const timeDiff = messageTime - commentTime;
        // Comment must be before message (positive diff) and within 48 hours
        return timeDiff > 0 && timeDiff <= FORTY_EIGHT_HOURS_MS;
      })
      .sort((a, b) => b.commentTime - a.commentTime); // Sort by most recent first
    
    // No eligible comments found
    if (eligibleComments.length === 0) {
      const allBeforeMessage = profileComments.filter(
        c => new Date(c.timestamp).getTime() < messageTime
      );
      
      if (allBeforeMessage.length === 0) {
        return {
          message,
          attributed: false,
          reason: 'No comments found before this message'
        };
      } else {
        return {
          message,
          attributed: false,
          reason: 'No comments found within 48 hours (all comments are older)'
        };
      }
    }
    
    // Attribute to the most recent eligible comment
    const mostRecentComment = eligibleComments[0];
    const timeDiffHours = (messageTime - mostRecentComment.commentTime) / (1000 * 60 * 60);
    
    return {
      message,
      attributed: true,
      attributed_to_comment: mostRecentComment.comment,
      time_difference_hours: Math.round(timeDiffHours * 100) / 100 // Round to 2 decimals
    };
  });
}