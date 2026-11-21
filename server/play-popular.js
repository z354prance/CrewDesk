'use strict';
// Popular answers (crewdesk284): everyone answers in secret, then two teams try to name the room's most common answers.
// Written for CrewDesk. Each prompt has lots of likely answers, and none asks anything personal.
const POPULAR = [
  // around the house
  'Name something you find in a kitchen drawer', 'Name something people keep in the garage', 'Name a room in a house', 'Name something you’d find under a couch cushion',
  'Name something that lives in the bathroom', 'Name something people put on a fridge door', 'Name a chore nobody likes', 'Name something you plug in',
  'Name something with a remote control', 'Name something people lose around the house', 'Name something in a junk drawer', 'Name something you’d find in a basement',
  'Name a household tool', 'Name something you water', 'Name something on a nightstand', 'Name something that beeps',
  'Name something with buttons', 'Name something you open every morning', 'Name something people collect', 'Name something you’d find in a medicine cabinet',
  // food and drink
  'Name a pizza topping', 'Name a breakfast food', 'Name a fruit', 'Name a vegetable people don’t like', 'Name a flavor of ice cream', 'Name a sandwich',
  'Name something you put on a hot dog', 'Name a kind of soup', 'Name a snack food', 'Name a candy bar', 'Name a kind of pie', 'Name a breakfast cereal',
  'Name a food that’s messy to eat', 'Name a kind of pasta', 'Name something you dip in ketchup', 'Name a spice', 'Name a food at a barbecue', 'Name a kind of cheese',
  'Name a hot drink', 'Name a soda flavor', 'Name a food at a movie theater', 'Name a fast food item', 'Name a holiday dessert', 'Name a food you eat with your hands',
  'Name something on a salad', 'Name a food that’s crunchy', 'Name a food that’s spicy', 'Name a kind of nut', 'Name a food at a state fair', 'Name something people grill',
  'Name a lunchbox snack', 'Name a food you’d find at a buffet', 'Name a food that comes in a can',
  // work and the office
  'Name something on an office desk', 'Name something in a break room', 'Name a reason someone is late to work', 'Name something people do on a lunch break',
  'Name something you’d hear in a meeting', 'Name office supplies people borrow and never return', 'Name something in a supply closet', 'Name a reason the printer won’t work',
  'Name something people keep in their car', 'Name a job that uses a uniform', 'Name a job that works nights', 'Name something you’d find in a toolbox',
  'Name a way to get to work', 'Name something that runs out at the office', 'Name a word people use too much at work', 'Name something on a computer keyboard',
  'Name something you need a password for', 'Name an app on most phones', 'Name something people do while on hold', 'Name a reason someone calls customer support',
  'Name something people say on a video call', 'Name a day of the week people like', 'Name something people bring to a potluck', 'Name something that makes a meeting run long',
  // out and about
  'Name something people bring to the beach', 'Name something you pack for a trip', 'Name a place people go on vacation', 'Name something at a campsite',
  'Name a ride at an amusement park', 'Name something at a carnival', 'Name an animal at the zoo', 'Name something in a park',
  'Name a store at the mall', 'Name something at a gas station', 'Name something you see at an airport', 'Name something on a road trip',
  'Name a place with a long line', 'Name something at a wedding', 'Name something at a birthday party', 'Name something at a baseball game',
  'Name something people do at the gym', 'Name something in a hotel room', 'Name something people buy at the grocery store every week', 'Name a place people go on a first date',
  'Name something you need for a picnic', 'Name something at a farmers market', 'Name something you see in a big city', 'Name something you see in the country',
  // animals and nature
  'Name a pet', 'Name an animal with spots', 'Name an animal that lives in the ocean', 'Name a farm animal', 'Name a bird', 'Name a bug',
  'Name an animal that’s really fast', 'Name an animal that sleeps a lot', 'Name an animal that’s good at climbing', 'Name a dog breed', 'Name something that’s green in nature', 'Name a flower',
  'Name a kind of tree', 'Name a kind of weather', 'Name something you see in the night sky', 'Name something that’s cold', 'Name something that melts', 'Name a sound you hear at night outside',
  'Name an animal people are scared of', 'Name something that grows', 'Name something you’d find at the bottom of a lake', 'Name an animal with a long tail',
  // seasons and holidays
  'Name something associated with winter', 'Name something associated with summer', 'Name something associated with fall', 'Name something associated with spring',
  'Name a Halloween costume', 'Name something on a Thanksgiving table', 'Name a holiday decoration', 'Name something people do on New Year’s Eve',
  'Name a New Year’s resolution', 'Name something associated with the Fourth of July', 'Name something people give as a gift', 'Name something in a stocking',
  'Name something people do on a snow day', 'Name something people do on a rainy day', 'Name something you do at a sleepover', 'Name a board game',
  // fun and games
  'Name a sport played with a ball', 'Name a card game', 'Name a sport you watch on TV', 'Name a superhero power', 'Name a musical instrument', 'Name a dance',
  'Name a famous cartoon animal', 'Name a game kids play at recess', 'Name something on a playground', 'Name a hobby', 'Name something people do to relax', 'Name a type of movie',
  'Name a fairy tale', 'Name a nursery rhyme', 'Name something magicians use', 'Name a reason people laugh', 'Name a toy', 'Name a video game everyone knows',
  'Name a famous landmark', 'Name a famous scientist', 'Name a color', 'Name a shape', 'Name a planet', 'Name a U.S. state people like to visit',
  'Name a country people like to visit', 'Name a big city in the U.S.', 'Name a language', 'Name a famous painter',
  // people and habits
  'Name something people do first thing in the morning', 'Name something people do before bed', 'Name something people do when they’re bored', 'Name something people do when they’re nervous',
  'Name something people forget', 'Name something people are always looking for', 'Name a reason people wake up at night', 'Name something people do in the car',
  'Name something people sing in the shower', 'Name a common fear', 'Name something people complain about', 'Name a reason people move',
  'Name something people save money for', 'Name something people do on the weekend', 'Name a good excuse for missing a party', 'Name something people do on their phone',
  'Name something that’s hard to do with your eyes closed', 'Name something people do with their hands when they talk', 'Name a nickname for a grandparent',
  // things in general
  'Name something with wheels', 'Name something with a screen', 'Name something round', 'Name something that’s sticky', 'Name something that’s soft', 'Name something sharp',
  'Name something with a lid', 'Name something that’s yellow', 'Name something that’s red', 'Name something that comes in pairs', 'Name something with a handle', 'Name something that has keys',
  'Name something that floats', 'Name something with stripes', 'Name something that rings', 'Name something you fold', 'Name something you wear on your head', 'Name something you wear on your feet',
  'Name something with a battery', 'Name something that’s heavy', 'Name something that’s tiny', 'Name something you can recycle', 'Name something that smells good', 'Name something that smells bad',
  'Name a vehicle', 'Name something that flies', 'Name something you can blow up', 'Name something you’d find in a backpack', 'Name something with a zipper', 'Name something made of glass',
];

module.exports = { POPULAR };
