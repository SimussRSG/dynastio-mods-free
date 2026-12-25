export const COMPONENTS = [
  #{
    name: "WelcomedPlayer",
    version: 1,
    fields: [
      #{ name: "uid", type: "string", default_value: "", max_length: 160 },
      #{ name: "nickname", type: "string", default_value: "", max_length: 128 },
      #{ name: "greeted", type: "bool", default_value: false }
    ]
  }
];
