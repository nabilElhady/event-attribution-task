import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { join } from 'path';
import { attributeMessagesToComments, Event, AttributedMessage } from './utils/attribution';

function main(): void {
  try {
    console.log('🚀 Starting event attribution process...\n');
    
    // Read input events from JSON file
    const inputPath = join(__dirname, 'data', 'events.json');
    console.log(`📖 Reading events from: ${inputPath}`);
    const rawData = readFileSync(inputPath, 'utf-8');
    const events: Event[] = JSON.parse(rawData);
    
    console.log(`✅ Loaded ${events.length} events`);
    console.log(`   - Comments: ${events.filter(e => e.type === 'comment').length}`);
    console.log(`   - Messages: ${events.filter(e => e.type === 'message').length}\n`);
    
    // Process attribution logic
    console.log('🔄 Processing attribution logic...');
    const attributedMessages: AttributedMessage[] = attributeMessagesToComments(events);
    
    // Summary statistics
    const attributedCount = attributedMessages.filter((m: AttributedMessage) => m.attributed).length;
    const unattributedCount = attributedMessages.filter((m: AttributedMessage) => !m.attributed).length;
    
    console.log(`✅ Attribution complete:`);
    console.log(`   - Attributed messages: ${attributedCount}`);
    console.log(`   - Unattributed messages: ${unattributedCount}\n`);
    
    // Ensure output directory exists
    const outputDir = join(__dirname, '..', 'output');
    mkdirSync(outputDir, { recursive: true });
    
    // Write results to output file
    const outputPath = join(outputDir, 'attributed.json');
    writeFileSync(
      outputPath, 
      JSON.stringify(attributedMessages, null, 2),
      'utf-8'
    );
    
    console.log(`💾 Results saved to: ${outputPath}\n`);
    console.log('🎉 Process completed successfully!');
    
  } catch (error) {
    console.error('❌ Error occurred:', error);
    process.exit(1);
  }
}

// Execute main function
main();